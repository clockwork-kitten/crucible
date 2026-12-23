import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

import metadata from "../package.json" with { type: "json" };

export const registry = "https://registry.npmjs.org/";
const candidate = `${metadata.name}@${metadata.version}`;
const budget = 180_000;
const spacing = 6000;
const limit = 31;

/** Resolve only the published archive and its distribution, never an install. */
export async function resolvePublic(
  directory,
  { EXPECTED_CANDIDATE, EXPECTED_INTEGRITY, EXPECTED_REGISTRY },
  {
    log = console.error,
    now = () => performance.now(),
    run = spawnSync,
    wait = sleep,
  } = {},
) {
  if (
    metadata.name !== "@clockwork-kitten/crucible" ||
    !/^\d+\.\d+\.\d+-alpha\.\d+$/.test(metadata.version) ||
    EXPECTED_CANDIDATE !== candidate ||
    EXPECTED_REGISTRY !== registry ||
    !/^sha512-[\d+/A-Za-z]{86}==$/.test(EXPECTED_INTEGRITY)
  ) {
    throw new Error("Missing or mismatched published candidate or integrity");
  }

  const start = now();
  let attempts = 0;
  let next = start;
  const context = () =>
    `${registry} ${candidate} attempt=${attempts} elapsed=${Math.floor(now() - start)}ms`;
  let lastError = "";

  async function read(command, arguments_) {
    for (;;) {
      if (attempts >= limit || next >= start + budget)
        throw new Error(
          `${context()} ${command}: resolution exhausted${lastError}`,
        );
      while (now() < next) await wait(Math.ceil(next - now()));
      const started = now();
      const remaining = Math.floor(start + budget - started);
      if (remaining <= 0)
        throw new Error(
          `${context()} ${command}: resolution deadline exceeded${lastError}`,
        );
      attempts++;
      next = started + spacing;
      const result = run(
        "npm",
        [
          command,
          candidate,
          ...arguments_,
          "--json",
          "--silent",
          "--prefer-online",
          "--fetch-retries=0",
          `--fetch-timeout=${remaining}`,
          `--registry=${registry}`,
          `--@clockwork-kitten:registry=${registry}`,
        ],
        { encoding: "utf8", killSignal: "SIGKILL", timeout: remaining },
      );
      log(`${context()} ${command} started=${Math.floor(started - start)}ms`);
      if (now() - start >= budget || result.error || result.signal)
        throw new Error(`${context()} ${command}: timeout or process failure`);
      let response;
      try {
        response = JSON.parse(result.stdout);
      } catch {
        // npm output can contain credentials, including in parse errors.
        throw new Error(`${context()} ${command}: invalid npm response`);
      }
      if (result.status === 0) {
        lastError = "";
        return response;
      }
      const error = response?.error;
      if (
        result.status !== 1 ||
        result.stderr ||
        Object.keys(response ?? {}).length !== 1 ||
        error?.code !== "ETARGET" ||
        Object.keys(error).length !== 3 ||
        error.summary !== `No matching version found for ${candidate}.` ||
        error.detail !==
          "In most cases you or one of your dependencies are requesting a package version that doesn't exist."
      ) {
        const code = [
          "E401",
          "E403",
          "E404",
          "EACCES",
          "EAUTH",
          "EINTEGRITY",
          "ETARGET",
        ].includes(error?.code)
          ? error.code
          : "npm failure";
        throw new Error(`${context()} ${command}: ${code}`);
      }
      lastError = " after ETARGET";
      log(`${context()} ${command}: ETARGET`);
    }
  }

  const archives = await read("pack", ["--pack-destination", directory]);
  const packed = archives?.[0];
  if (
    !Array.isArray(archives) ||
    archives.length !== 1 ||
    packed?.name !== metadata.name ||
    packed.version !== metadata.version ||
    packed.integrity !== EXPECTED_INTEGRITY
  )
    throw new Error(`${context()} unexpected archive identity or integrity`);
  const distribution = await read("view", ["dist"]);
  if (
    distribution?.integrity !== packed.integrity ||
    distribution.attestations?.provenance?.predicateType !==
      "https://slsa.dev/provenance/v1"
  )
    throw new Error(
      `${context()} missing public provenance or mismatched tarball integrity`,
    );
  return packed;
}
