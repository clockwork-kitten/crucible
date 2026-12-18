import type { EngineResult, PolicyLock } from "@clockwork-kitten/crux/types";

import published from "@clockwork-kitten/crux/policy/existing-behavior" with { type: "json" };
import catalog from "@clockwork-kitten/crux/vectors/crucible" with { type: "json" };
import { describe, expect, it } from "vitest";

import type { CodeOptions } from "./index.js";

import { hash, valid } from "./contracts.js";
import { checkCode, fixCode, getManifest } from "./index.js";

const schemaVersion = "1.0.0";
const registryUrl = "https://registry.npmjs.org/";
const policyPackage = {
  integrity:
    "sha512-7NWduVMDLxX1eO4iNj7B412fzJpgIEMKvzVWKGEu/vDQB8gUpayGPi4RCLU9dfAVhqCBNAHduU5UmXth1NYlbA==",
  name: "@clockwork-kitten/crux",
  registryUrl,
  version: "0.1.0-alpha.3",
} as const;
const engineIntegrity = `sha512-${Buffer.alloc(64, 1).toString("base64")}`;
const path = "src/index.ts";
const ruleId = "crux/code/no-var";
const revision = "5e1b523b34c58d744c93db3654e9eff6eeccd5ce";
type Locked = CodeOptions & { lock: PolicyLock };

function fixture(promote = true): Locked {
  const data: unknown = structuredClone(published);
  if (!valid.policy(data)) throw new Error("Invalid published policy");
  if (promote)
    for (const rule of data.rules) {
      if (rule.owner === "crucible")
        Object.assign(rule, { defaultSeverity: "error", lifecycle: "error" });
    }
  const manifest = getManifest();
  const component = {
    capabilities: [],
    manifestHash: hash("fixture"),
    verdictProducing: true as const,
  };
  const record = {
    integrity: engineIntegrity,
    registryUrl,
    version: manifest.package.version,
  };
  const environment: PolicyLock["environment"] = {
    nodeMajor: process.versions.node.startsWith("24.") ? 24 : 26,
    operatingSystem: process.platform === "darwin" ? "darwin" : "linux",
    packageManagerLock: "bun.lock",
    verdictRuntime: "node",
  };
  const lock: PolicyLock = {
    bundleId: "crucible-fixture-v1",
    capabilities: [...manifest.capabilities],
    components: {
      canon: {
        ...component,
        componentId: "canon",
        package: { ...record, name: "@clockwork-kitten/canon" },
        role: "engine",
      },
      conform: {
        ...component,
        componentId: "conform",
        package: { ...record, name: "@clockwork-kitten/conform" },
        role: "orchestrator",
      },
      crucible: {
        ...component,
        capabilities: manifest.capabilities,
        componentId: "crucible",
        manifestHash: manifest.manifestHash,
        package: { ...record, name: "@clockwork-kitten/crucible" },
        role: "engine",
      },
      crux: {
        capabilities: [],
        componentId: "crux",
        manifestHash: null,
        package: { ...policyPackage },
        role: "policy",
        verdictProducing: false,
      },
      tools: [],
    },
    effectivePolicyHash: hash(data),
    effectivePolicyInputs: [
      { contentHash: hash(data), inputId: "policy.json", kind: "base-policy" },
    ],
    environment: { ...environment },
    policyPackage: { ...policyPackage },
    repository: { declaredShape: "typescript-package", profile: "static" },
    schemaMajors: { lock: 1, policy: 1, result: 1 },
    schemaVersion,
  };
  return {
    effectivePolicy: data,
    engineIntegrity,
    environment,
    files: [{ content: "var x = 1;", fileClass: "source", path }],
    lock,
    repository: { revision },
    runId: "standalone",
    scope: { kind: "repository", paths: [] },
  };
}

function verifyVector(
  vector: (typeof catalog.vectors)[number],
  result: EngineResult,
) {
  const observed = result.findings.some(
    (f) =>
      vector.ruleIds.includes(f.ruleId) &&
      f.owner === "crucible" &&
      f.state === "active",
  )
    ? "fail"
    : "pass";
  if (
    result.completionState !== "complete" ||
    observed !== vector.expectedOutcome
  )
    throw new Error(`Vector mismatch: ${vector.vectorId}`);
}

describe("engine contract fixture v1", () => {
  it("covers every owned ID without promoting or writing proposed rules", async () => {
    const options = fixture(false);
    const manifest = getManifest();
    expect(manifest.implementedRuleIds).toEqual(
      published.rules
        .filter((r) => r.owner === "crucible")
        .map((r) => r.ruleId)
        .toSorted(),
    );
    expect(manifest.vectorCoverageIds).toEqual(
      catalog.vectors.map((v) => v.vectorId).toSorted(),
    );
    expect(manifest.fixerFileClasses).toEqual([]);
    options.lock.repository.profile = "full";
    const result = await fixCode(options);
    expect(result.effectivePolicyHash).toBe(
      "e6de75811d2ab5ddf97715de722ac6445fb73197e6a7de3e43e1a56766d1b220",
    );
    expect(result).toMatchObject({
      classification: "pass",
      command: "fix",
      counts: { failing: 0, info: 12 },
    });
    expect(
      result.findings.every(
        (f) =>
          f.state === "proposed" &&
          f.disposition === "not-enforced" &&
          f.fixStatus === "not-fixable",
      ),
    ).toBe(true);
  });
  it.each(catalog.vectors)(
    "checks $vectorId and rejects its inversion",
    async (vector) => {
      const options = fixture();
      options.files = [{ ...vector.fixture, fileClass: "source" }];
      const result = await checkCode(options);
      verifyVector(vector, result);
      expect(() =>
        verifyVector(
          {
            ...vector,
            expectedOutcome:
              vector.expectedOutcome === "pass" ? "fail" : "pass",
          },
          result,
        ),
      ).toThrow("Vector mismatch");
    },
  );
  it("preserves owned output across serialized integrated inputs and reports fix residue", async () => {
    const options = fixture();
    options.files = [
      ...options.files,
      { content: "a == b;", fileClass: "source", path: "src/a.ts" },
      { content: "var x;", fileClass: "documentation", path: "src/guide.ts" },
      { content: "var x;", fileClass: "source", path: "src/vendor/index.ts" },
    ];
    const standalone = await checkCode(options);
    expect(standalone.effectivePolicyHash).toBe(
      "daf206e0633ba3a4cf9921f75793ca291c3ba0b1b6c295f85710f7838ec7bf14",
    );
    const payload = JSON.stringify({
      ...options,
      files: options.files.toReversed(),
      runId: "integrated",
    });
    const integrated = await checkCode(JSON.parse(payload));
    expect(integrated).toEqual({ ...standalone, runId: "integrated" });
    expect(standalone).toMatchObject({
      classification: "fail",
      counts: { error: 2, failing: 2, total: 2 },
      findings: [
        { disposition: "active", ruleId: "crux/code/strict-equality" },
        { disposition: "active", ruleId },
      ],
    });
    expect(await fixCode(options)).toEqual({ ...standalone, command: "fix" });
  });
  it("preserves the fingerprint across line moves and limits baseline counts", async () => {
    const options = fixture();
    options.files = [{ content: "a == b;", fileClass: "source", path }];
    const {
      findings: [first],
    } = await checkCode(options);
    options.baseline = {
      baselineId: "sample",
      bundleId: options.lock.bundleId,
      effectivePolicyHash: options.lock.effectivePolicyHash,
      entries: [
        {
          findingState: "active",
          record: {
            algorithm: "sha256",
            count: 1,
            fingerprint: first.fingerprint.value,
            fingerprintVersion: schemaVersion,
            path,
            ruleId: first.ruleId,
            schemaVersion,
            structuralSummary: "Equality",
          },
        },
      ],
      fingerprintVersion: schemaVersion,
      migrations: [],
      repositoryRevision: revision,
      schemaVersion,
    };
    options.files = [
      { content: "\na == b;\na == b;", fileClass: "source", path },
    ];
    expect(await checkCode(options)).toMatchObject({
      classification: "fail",
      counts: { failing: 1 },
      findings: [
        {
          fingerprint: first.fingerprint,
          matchedRecord: { kind: "baseline" },
          state: "baselined",
        },
        { fingerprint: { occurrenceOrdinal: 2 }, state: "active" },
      ],
    });
  });
  it("binds scoped exceptions and rejects unknown references", async () => {
    const options = fixture();
    const exceptions: NonNullable<CodeOptions["exceptions"]> = {
      entries: [
        {
          createdBy: "team",
          createdOn: "2026-01-01",
          exceptionId: "debt",
          owner: "team",
          rationale: "Existing debt",
          reference: "https://example.org/review",
          ruleId,
          ruleOwner: "crucible",
          scope: { kind: "paths", paths: [path] },
        },
      ],
      ledgerId: "sample",
      schemaVersion,
    };
    options.exceptions = exceptions;
    options.lock.effectivePolicyInputs.unshift({
      contentHash: hash(exceptions),
      inputId: "exceptions.json",
      kind: "exception-ledger",
    });
    options.lock.effectivePolicyHash = hash({
      effectivePolicy: options.effectivePolicy,
      exceptions,
    });
    expect(await checkCode(options)).toMatchObject({
      classification: "pass",
      findings: [{ matchedRecord: { recordId: "debt" }, state: "excepted" }],
    });
    exceptions.entries[0].ruleId = "crux/code/unknown";
    expect(await checkCode(options)).toMatchObject({
      completionState: "compatibility-failure",
    });
    options.lock.effectivePolicyInputs[0].contentHash = hash(exceptions);
    options.lock.effectivePolicyHash = hash({
      effectivePolicy: options.effectivePolicy,
      exceptions,
    });
    expect(await checkCode(options)).toMatchObject({
      completionState: "integrity-failure",
    });
  });
  it("reports disabled overrides instead of silently passing", async () => {
    const options = fixture();
    const repositoryPolicy: NonNullable<CodeOptions["repositoryPolicy"]> = {
      profileId: "static",
      repositoryShape: "typescript-package",
      schemaVersion,
      severityOverrides: [
        {
          owner: "crucible",
          rationale: "Migration",
          reference: "https://example.org/review",
          ruleId,
          severity: "disabled",
        },
      ],
    };
    options.repositoryPolicy = repositoryPolicy;
    options.lock.effectivePolicyInputs.push({
      contentHash: hash(repositoryPolicy),
      inputId: "repository.json",
      kind: "repository-policy",
    });
    options.lock.effectivePolicyHash = hash({
      effectivePolicy: options.effectivePolicy,
      repositoryPolicy,
    });
    expect(await checkCode(options)).toMatchObject({
      classification: "pass-review-required",
      findings: [{ disposition: "disabled-by-override" }],
    });
  });
  it.each(["unknown", "unimplemented"])(
    "fails %s applicable rules",
    async (state) => {
      const options = fixture();
      const rule = options.effectivePolicy.rules.find(
        (r) => r.ruleId === ruleId,
      );
      if (!rule) throw new Error("Missing fixture rule");
      if (state === "unknown") rule.ruleId = "crux/code/unknown";
      else rule.implementation.capabilities.push("missing");
      options.lock.effectivePolicyHash =
        options.lock.effectivePolicyInputs[0].contentHash = hash(
          options.effectivePolicy,
        );
      expect(await checkCode(options)).toMatchObject({
        classification: "fail",
        findings: [{ kind: "integrity", state }],
      });
    },
  );
  it("rejects unauthorized writers", async () => {
    const options = fixture();
    options.lock.repository.profile = "full";
    const rule = options.effectivePolicy.rules.find(
      (item) => item.ruleId === ruleId,
    );
    if (!rule) throw new Error("Missing fixture rule");
    rule.fix = {
      kind: "bounded",
      maxPasses: 1,
      writableFileClasses: ["documentation"],
    };
    options.lock.effectivePolicyHash =
      options.lock.effectivePolicyInputs[0].contentHash = hash(
        options.effectivePolicy,
      );
    expect(await fixCode(options)).toMatchObject({
      classification: "fail",
      completionState: "integrity-failure",
      findings: [{ fixStatus: "not-fixable", state: "unimplemented" }],
    });
  });
  it("limits checks to selected paths and fails incomplete scope", async () => {
    const options = fixture();
    options.files = [
      ...options.files,
      { content: "const x = 1;", fileClass: "source", path: "src/ok.ts" },
    ];
    options.scope = { kind: "paths", paths: ["src/ok.ts"] };
    expect(await checkCode(options)).toMatchObject({
      classification: "pass",
      findings: [],
    });
    options.scope.paths.push("src/missing.ts");
    expect(await checkCode(options)).toMatchObject({
      classification: "fail",
      completionState: "incomplete",
    });
  });
  it("never treats an unknown suppression form as permission to suppress", async () => {
    const options = fixture();
    const rule = options.effectivePolicy.rules.find(
      (item) => item.ruleId === ruleId,
    );
    if (!rule) throw new Error("Missing fixture rule");
    rule.suppressionFormIds.push("unknown");
    options.lock.effectivePolicyHash =
      options.lock.effectivePolicyInputs[0].contentHash = hash(
        options.effectivePolicy,
      );
    expect(await checkCode(options)).toMatchObject({
      classification: "fail",
      findings: [{ disposition: "active", kind: "integrity", ruleId }],
    });
  });
  it("rejects invalid snapshots and malformed locks before analysis", async () => {
    const options = fixture();
    await expect(
      fixCode({
        ...options,
        files: [{ content: "", fileClass: "source", path: "../bad.ts" }],
      }),
    ).rejects.toThrow("Invalid snapshot");
    await expect(
      checkCode({
        ...options,
        lock: { ...options.lock, bundleId: "invalid bundle" },
      }),
    ).rejects.toThrow("Invalid Crux inputs");
  });
  it("fails mismatches, unsupported runtimes, parse errors and unlocked CI", async () => {
    const options = fixture(false);
    expect(await checkCode({ ...options, lock: null })).toMatchObject({
      classification: "fail",
      completionState: "unlocked",
    });
    const active = fixture();
    active.files = [{ content: "var =", fileClass: "source", path }];
    expect(await checkCode(active)).toMatchObject({
      completionState: "incomplete",
    });
    options.environment.verdictRuntime = "bun";
    expect(await checkCode(options)).toMatchObject({
      completionState: "unsupported",
    });
    for (const modify of [
      (o: Locked) => (o.lock.policyPackage.version = "0.1.0-alpha.2"),
      (o: Locked) =>
        (o.lock.components.crux.package.integrity = engineIntegrity),
      (o: Locked) =>
        (o.lock.components.crucible.manifestHash = hash("different")),
      (o: Locked) => o.lock.effectivePolicyInputs.pop(),
      (o: Locked) => (o.effectivePolicy.policyVersion = "2.0.0"),
      (o: Locked) => o.lock.schemaMajors.policy++,
    ]) {
      const changed = fixture();
      modify(changed);
      expect(await fixCode(changed)).toMatchObject({
        classification: "fail",
        completionState: "compatibility-failure",
      });
    }
  });
});
