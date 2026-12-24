import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { get } from "node:https";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import metadata from "../package.json" with { type: "json" };

export const registry = "https://registry.npmjs.org/";
const { name, version } = metadata;
const candidate = `${name}@${version}`;
const manifestUrl = `${registry}${name.replace("/", "%2f")}`;
const tarball = `${registry}${name}/-/crucible-${version}.tgz`;
const budget = 180_000;
const spacing = 6000;
const limit = 31;

/** Resolve the confirmed publication without pacote's implicit integrity retry. */
export async function resolvePublic(
  directory,
  { EXPECTED_CANDIDATE, EXPECTED_INTEGRITY, EXPECTED_REGISTRY },
  {
    log = console.error,
    now = () => performance.now(),
    request = get,
    wait = sleep,
  } = {},
) {
  if (
    name !== "@clockwork-kitten/crucible" ||
    !/^\d+\.\d+\.\d+-alpha\.\d+$/.test(version) ||
    EXPECTED_CANDIDATE !== candidate ||
    EXPECTED_REGISTRY !== registry ||
    !/^sha512-[\d+/A-Za-z]{86}==$/.test(EXPECTED_INTEGRITY)
  )
    throw new Error("Missing or mismatched published candidate or integrity");

  const start = now();
  const deadline = start + budget;
  let attempts = 0;
  let next = start;
  const context = () =>
    `${registry} ${candidate} attempt=${attempts} elapsed=${Math.floor(now() - start)}ms`;

  async function read(phase, url) {
    if (attempts >= limit || next >= deadline)
      throw new Error(`${context()} ${phase}: resolution exhausted`);
    while (now() < next) await wait(Math.ceil(next - now()));
    const started = now();
    const remaining = Math.floor(deadline - started);
    if (remaining <= 0)
      throw new Error(`${context()} ${phase}: deadline exceeded`);
    attempts++;
    const signal = AbortSignal.timeout(remaining);
    let status;
    let bytes;
    try {
      // A fresh connection, no redirects, no retry, and cancellation through body EOF.
      const client = request(url, { agent: false, signal });
      next = now() + spacing;
      const [response] = await once(client, "response");
      status = response.statusCode;
      if (status === 200) bytes = await buffer(response);
      else response.destroy();
    } catch {
      // Transport errors may contain private URLs or headers.
      throw new Error(
        `${context()} ${phase}: ${signal.aborted ? "timeout" : "request failed"}`,
      );
    }
    log(`${context()} ${phase} started=${Math.floor(started - start)}ms`);
    if (now() >= deadline || signal.aborted)
      throw new Error(`${context()} ${phase}: timeout`);
    if (status !== 200)
      throw new Error(`${context()} ${phase}: HTTP ${status}`);
    return bytes;
  }

  async function readDistribution(phase) {
    for (;;) {
      const bytes = await read(phase, manifestUrl);
      let document;
      try {
        document = JSON.parse(bytes.toString("utf8"));
      } catch {
        throw new Error(`${context()} ${phase}: invalid registry JSON`);
      }
      const versions = document?.versions;
      if (
        document?.name !== name ||
        document._id !== name ||
        "error" in document ||
        document.time?.unpublished !== undefined ||
        !versions ||
        typeof versions !== "object" ||
        Array.isArray(versions) ||
        Object.keys(versions).length === 0
      )
        throw new Error(`${context()} ${phase}: invalid registry metadata`);

      // npm pack's ETARGET and npm view's version E404 both arise from
      // a valid package document missing the requested version, not HTTP 404.
      if (!Object.hasOwn(versions, version)) {
        if (
          !Object.entries(versions).every(
            ([key, entry]) => entry?.name === name && entry.version === key,
          )
        )
          throw new Error(`${context()} ${phase}: ambiguous registry metadata`);
        log(`${context()} ${phase}: exact version absent`);
        continue;
      }
      const entry = versions[version];
      if (
        entry?.name !== name ||
        entry.version !== version ||
        entry.dist?.tarball !== tarball ||
        entry.dist.integrity !== EXPECTED_INTEGRITY
      )
        throw new Error(
          `${context()} ${phase}: unexpected identity or integrity`,
        );
      return entry.dist;
    }
  }

  await readDistribution("pack");
  const bytes = await read("archive", tarball);
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  if (integrity !== EXPECTED_INTEGRITY)
    throw new Error(`${context()} archive: integrity mismatch`);
  const archive = path.join(directory, "candidate.tgz");
  writeFileSync(archive, bytes);
  const timeout = Math.floor(deadline - now());
  if (timeout <= 0) throw new Error(`${context()} archive: deadline exceeded`);
  let packed;
  try {
    [packed] = JSON.parse(
      execFileSync(
        "npm",
        [
          "pack",
          archive,
          "--offline",
          "--dry-run",
          "--ignore-scripts",
          "--json",
        ],
        {
          cwd: directory,
          encoding: "utf8",
          killSignal: "SIGKILL",
          stdio: "pipe",
          timeout,
        },
      ),
    );
  } catch {
    throw new Error(`${context()} offline archive inspection failed`);
  }
  if (
    packed?.name !== name ||
    packed.version !== version ||
    packed.integrity !== integrity
  )
    throw new Error(`${context()} unexpected archive identity or integrity`);
  const distribution = await readDistribution("view");
  if (now() >= deadline)
    throw new Error(`${context()} view: deadline exceeded`);
  if (
    distribution.attestations?.provenance?.predicateType !==
    "https://slsa.dev/provenance/v1"
  )
    throw new Error(`${context()} missing public provenance`);
  return packed;
}
