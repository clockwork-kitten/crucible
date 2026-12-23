import { describe, expect, it, vi } from "vitest";

import { name, version } from "../package.json";
import { resolvePublic } from "./public-resolution.mjs";

const candidate = `${name}@${version}`;
const integrity = `sha512-${"a".repeat(86)}==`;
const archive = { integrity, name, version };
const distribution = {
  attestations: {
    provenance: { predicateType: "https://slsa.dev/provenance/v1" },
  },
  integrity,
};
const absent = {
  code: "ETARGET",
  detail:
    "In most cases you or one of your dependencies are requesting a package version that doesn't exist.",
  summary: `No matching version found for ${candidate}.`,
};

function registry(respond) {
  let time = 0;
  const publish = vi.fn(() => ({
    EXPECTED_CANDIDATE: candidate,
    EXPECTED_INTEGRITY: integrity,
    EXPECTED_REGISTRY: "https://registry.npmjs.org/",
  }));
  const trace = [];
  const log = vi.fn();
  const run = (bin, arguments_, { timeout }) => {
    const [command, target] = arguments_;
    expect(bin).toBe("npm");
    expect(target).toBe(candidate);
    expect(arguments_).toEqual(
      expect.arrayContaining([
        "--registry=https://registry.npmjs.org/",
        "--@clockwork-kitten:registry=https://registry.npmjs.org/",
        "--fetch-retries=0",
        `--fetch-timeout=${180_000 - time}`,
      ]),
    );
    trace.push([command, time, timeout]);
    const {
      duration = 0,
      error,
      stderr = "",
      value,
    } = respond(trace.length, command);
    time += Math.min(duration, timeout);
    return {
      status: error ? 1 : 0,
      stderr,
      stdout: JSON.stringify(
        error
          ? { error }
          : (value ?? (command === "pack" ? [archive] : distribution)),
      ),
    };
  };
  const proof = resolvePublic("fixture", publish(), {
    log,
    now: () => time,
    run,
    wait: async (delay) => {
      time += delay;
    },
  });
  return {
    log,
    proof: proof.finally(() => expect(publish).toHaveBeenCalledOnce()),
    trace,
  };
}

describe("published consumer", () => {
  it("resolves an immediately visible archive once", async () => {
    const { proof, trace } = registry(() => ({}));
    await expect(proof).resolves.toEqual(archive);
    expect(trace).toEqual([
      ["pack", 0, 180_000],
      ["view", 6000, 174_000],
    ]);
  });

  it("shares elapsed time across slow pack and delayed distribution reads", async () => {
    const { proof, trace } = registry((attempt) =>
      attempt % 2
        ? { duration: attempt === 1 ? 8000 : 100, error: absent }
        : {},
    );
    await expect(proof).resolves.toEqual(archive);
    expect(trace).toEqual([
      ["pack", 0, 180_000],
      ["pack", 8000, 172_000],
      ["view", 14_000, 166_000],
      ["view", 20_000, 160_000],
    ]);
  });

  it("stops before starting a zero-budget request", async () => {
    const { proof, trace } = registry(() => ({ error: absent }));
    await expect(proof).rejects.toThrow(
      /attempt=30 elapsed=174000ms .*exhausted after ETARGET/,
    );
    expect(trace).toEqual(
      Array.from({ length: 30 }, (_, index) => [
        "pack",
        index * 6000,
        180_000 - index * 6000,
      ]),
    );
  });

  it("rejects a late success and caps the last request", async () => {
    const { proof, trace } = registry((attempt) => ({
      duration: attempt === 1 ? 179_000 : 5000,
    }));
    await expect(proof).rejects.toThrow(/timeout/);
    expect(trace).toEqual([
      ["pack", 0, 180_000],
      ["view", 179_000, 1000],
    ]);
  });

  it.each([
    { ...absent, summary: `No matching version found for ${candidate}0.` },
    { ...absent, summary: "No matching version found for other@1.0.0." },
    { ...absent, detail: "ambiguous private-data" },
    { ...absent, code: "E401" },
    { ...absent, code: "E404" },
    { ...absent, code: "EINTEGRITY" },
  ])("refuses unrelated or ambiguous errors: %j", async (error) => {
    const { log, proof, trace } = registry(() => ({ error }));
    await expect(proof).rejects.toThrow(/attempt=1 .*pack: E/);
    expect(trace).toHaveLength(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-data");
  });

  it("does not accept mixed errors", async () => {
    const { proof, trace } = registry(() => ({
      error: absent,
      stderr: "E403",
    }));
    await expect(proof).rejects.toThrow(/pack: ETARGET/);
    expect(trace).toHaveLength(1);
  });

  it.each([
    { EXPECTED_CANDIDATE: `${candidate}0` },
    { EXPECTED_REGISTRY: "https://other.example/" },
    { EXPECTED_INTEGRITY: "" },
  ])(
    "refuses a different publication before contacting npm",
    async (change) => {
      const run = vi.fn();
      await expect(
        resolvePublic(
          "fixture",
          {
            EXPECTED_CANDIDATE: candidate,
            EXPECTED_INTEGRITY: integrity,
            EXPECTED_REGISTRY: "https://registry.npmjs.org/",
            ...change,
          },
          { run },
        ),
      ).rejects.toThrow(/candidate/);
      expect(run).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ...archive, name: "other" },
    { ...archive, integrity: "wrong" },
  ])("stops on archive mismatch", async (value) => {
    const { proof, trace } = registry(() => ({ value: [value] }));
    await expect(proof).rejects.toThrow(/identity or integrity/);
    expect(trace).toHaveLength(1);
  });

  it("never retries missing provenance", async () => {
    const { proof, trace } = registry((_, command) =>
      command === "view" ? { value: { integrity } } : {},
    );
    await expect(proof).rejects.toThrow(/provenance/);
    expect(trace).toHaveLength(2);
  });
});
