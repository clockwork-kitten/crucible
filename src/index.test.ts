import type { EngineResult, PolicyLock } from "@clockwork-kitten/crux/types";

import published from "@clockwork-kitten/crux/policy/existing-behavior" with { type: "json" };
import catalog from "@clockwork-kitten/crux/vectors/crucible" with { type: "json" };
import { afterEach, describe, expect, it, vi } from "vitest";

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

// Simulate a future published digest only in the owner-vector and enforcement fixtures.
const testPeer = vi.hoisted((): { digest?: string } => ({}));
vi.mock(import("./contracts.js"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    get basePolicyHash() {
      return testPeer.digest ?? actual.basePolicyHash;
    },
  };
});
afterEach(() => {
  delete testPeer.digest;
});

// Exercise implementation guards as if the unsupported requirement came from
// a future trusted peer, not from a repository editing the published policy.
async function checkFutureRequirement(
  options: Locked,
  operation: typeof checkCode,
) {
  const digest = hash(options.effectivePolicy);
  testPeer.digest = digest;
  options.lock.effectivePolicyHash = digest;
  options.lock.effectivePolicyInputs[0].contentHash = digest;
  const result = await operation(options);
  expect(result).toMatchObject({
    classification: "fail",
    completionState: "integrity-failure",
    counts: { failing: 1, info: 11, total: 12 },
  });
  return result.findings[0];
}

function fixture(promote = true): Locked {
  const data: unknown = structuredClone(published);
  if (!valid.policy(data)) throw new Error("Invalid published policy");
  if (promote) {
    for (const rule of data.rules) {
      if (rule.owner === "crucible")
        Object.assign(rule, { defaultSeverity: "error", lifecycle: "error" });
    }
    testPeer.digest =
      "daf206e0633ba3a4cf9921f75793ca291c3ba0b1b6c295f85710f7838ec7bf14";
  } else delete testPeer.digest;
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
  it("binds the published base, glossary additions and normalized policy independently", async () => {
    const options = fixture(false);
    const repositoryGlossary = [
      { definition: "Repository widget", term: "widget" },
    ];
    options.effectivePolicy.studioGlossary.push(
      ...structuredClone(repositoryGlossary),
    );
    options.lock.effectivePolicyInputs.unshift({
      contentHash: hash(repositoryGlossary),
      inputId: "glossary.json",
      kind: "repository-config",
    });
    options.lock.effectivePolicyHash = hash(options.effectivePolicy);
    const input = { ...options, repositoryGlossary };
    for (const operation of [checkCode, fixCode]) {
      const result = await operation(input);
      expect(result).toMatchObject({
        classification: "pass",
        completionState: "complete",
        counts: { failing: 0, info: 12, total: 12 },
        effectivePolicyHash: options.lock.effectivePolicyHash,
      });
      expect(
        result.findings.every((item) => item.disposition === "not-enforced"),
      ).toBe(true);
      for (const change of [
        (copy: typeof input) =>
          (copy.lock.effectivePolicyInputs[0].contentHash = hash("wrong")),
        (copy: typeof input) =>
          (copy.lock.effectivePolicyInputs[1].contentHash =
            copy.lock.effectivePolicyHash),
        (copy: typeof input) =>
          (copy.lock.effectivePolicyHash = hash(published)),
        (copy: typeof input) =>
          (copy.repositoryGlossary[0].definition = "unlocked"),
      ]) {
        const copy = structuredClone(input);
        change(copy);
        expect(await operation(copy)).toMatchObject({
          classification: "fail",
          completionState: "compatibility-failure",
        });
      }
    }
  });
  it.each([
    "unbound",
    "replacement",
    "duplicate",
    "edited-rule",
    "mismatched-definition",
  ])("rejects a rehashed %s glossary policy", async (edit) => {
    const options = fixture(false);
    const repositoryGlossary = [
      { definition: "Repository widget", term: "widget" },
    ];
    const policy = options.effectivePolicy;
    if (edit === "replacement") policy.studioGlossary[0].definition = "edited";
    if (edit === "duplicate")
      repositoryGlossary[0].term = policy.studioGlossary[0].term;
    if (edit === "edited-rule") policy.rules.pop();
    policy.studioGlossary.push(...structuredClone(repositoryGlossary));
    if (edit === "mismatched-definition")
      repositoryGlossary[0].definition = "Absent from normalized policy";
    if (edit !== "unbound") {
      options.repositoryGlossary = repositoryGlossary;
      options.lock.effectivePolicyInputs.unshift({
        contentHash: hash(repositoryGlossary),
        inputId: "glossary.json",
        kind: "repository-config",
      });
    }
    options.lock.effectivePolicyHash = hash(policy);
    for (const operation of [checkCode, fixCode]) {
      expect(await operation(options)).toMatchObject({
        classification: "fail",
        completionState: "integrity-failure",
      });
    }
  });
  it.each([
    "delete",
    "owner",
    "aspect",
    "fileClass",
    "checkKind",
    "domains",
    "vectors",
    "promotion",
  ])("rejects rehashed base edits: %s", async (edit) => {
    const options = fixture(false);
    const rules = options.effectivePolicy.rules;
    const rule = rules.find((item) => item.ruleId === ruleId);
    if (!rule) throw new Error("Missing fixture rule");
    if (edit === "delete") rules.splice(rules.indexOf(rule), 1);
    if (edit === "owner") rule.owner = "canon";
    if (edit === "aspect") rule.aspect = "other";
    if (edit === "fileClass") rule.fileClass = "test";
    if (edit === "checkKind") rule.checkKind = "executing";
    if (edit === "domains") rule.domains[0] = "source.other";
    if (edit === "vectors") rule.vectors.pop();
    if (edit === "promotion")
      Object.assign(rule, { defaultSeverity: "error", lifecycle: "error" });
    options.lock.effectivePolicyHash = hash(options.effectivePolicy);
    for (const operation of [checkCode, fixCode])
      expect(await operation(options)).toMatchObject({
        classification: "fail",
        completionState: "integrity-failure",
        counts: { failing: 1 },
        findings: [{ disposition: "active", kind: "integrity", ruleId }],
      });
  });
  it.each(["typescript-packag", "workspace-monorepo"])(
    "rejects unsupported shape %s before dispatch",
    async (shape) => {
      const options = fixture(false);
      options.lock.repository.declaredShape = shape;
      for (const operation of [checkCode, fixCode])
        expect(await operation(options)).toMatchObject({
          classification: "fail",
          completionState: "unsupported",
        });
    },
  );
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
      if (vector.expectedOutcome === "fail") {
        expect(result.classification).toBe("fail");
        expect(result.counts.failing).toBeGreaterThan(0);
        expect(result.counts.failing).toBe(result.counts.error);
        expect(result.findings).toContainEqual(
          expect.objectContaining({
            disposition: "active",
            effectiveSeverity: "error",
            kind: "policy",
            ruleId: vector.ruleIds[0],
            state: "active",
          }),
        );
      }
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
      counts: { error: 1, failing: 1, total: 1 },
      findings: [
        {
          disposition: "active",
          kind: "integrity",
          location: { path: "exceptions.json" },
          ruleId: "crux/code/unknown",
          state: "unknown",
        },
      ],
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
  it.each(["unknown", "removed", "valid"])(
    "validates %s references without suppressing integrity",
    async (state) => {
      const options = fixture(false);
      const id = state === "unknown" ? "crux/code/unknown" : ruleId;
      const rule = options.effectivePolicy.rules.find(
        (item) => item.ruleId === ruleId,
      );
      if (!rule) throw new Error("Missing fixture rule");
      if (state === "removed")
        Object.assign(rule, {
          deprecated: rule.introduced,
          lifecycle: "removed",
          removed: rule.introduced,
        });
      const exceptions: NonNullable<CodeOptions["exceptions"]> = {
        entries: [
          {
            createdBy: "team",
            createdOn: "2026-01-01",
            exceptionId: "debt",
            owner: "team",
            rationale: "private details",
            reference: "https://example.org/review",
            ruleId: id,
            ruleOwner: "crucible",
            scope: { kind: "repository" },
          },
        ],
        ledgerId: "sample",
        schemaVersion,
      };
      const repositoryPolicy: NonNullable<CodeOptions["repositoryPolicy"]> = {
        profileId: "static",
        repositoryShape: "typescript-package",
        schemaVersion,
        severityOverrides: [
          {
            owner: "crucible",
            rationale: "private details",
            reference: "https://example.org/review",
            ruleId: id,
            severity: "disabled",
          },
        ],
      };
      if (state === "valid") repositoryPolicy.severityOverrides = [];
      options.exceptions = exceptions;
      options.repositoryPolicy = repositoryPolicy;
      options.lock.effectivePolicyInputs = [
        {
          contentHash: hash(exceptions),
          inputId: "exceptions.json",
          kind: "exception-ledger",
        },
        {
          contentHash: hash(published),
          inputId: "policy.json",
          kind: "base-policy",
        },
        {
          contentHash: hash(repositoryPolicy),
          inputId: "repository.json",
          kind: "repository-policy",
        },
      ];
      options.lock.effectivePolicyHash = hash({
        effectivePolicy: options.effectivePolicy,
        exceptions,
        repositoryPolicy,
      });
      if (state === "valid") {
        expect(await checkCode(options)).toMatchObject({
          classification: "pass",
          completionState: "complete",
          counts: { failing: 0, info: 12 },
        });
        return;
      }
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
              fingerprint: hash("fixture"),
              fingerprintVersion: schemaVersion,
              path,
              ruleId: id,
              schemaVersion,
              structuralSummary: "private details",
            },
          },
        ],
        fingerprintVersion: schemaVersion,
        migrations: [],
        repositoryRevision: revision,
        schemaVersion,
      };
      for (const operation of [checkCode, fixCode]) {
        const result = await operation(options);
        expect(result).toMatchObject({
          classification: "fail",
          completionState: "integrity-failure",
          counts: { error: 3, failing: 3, reviewRequired: 0, total: 3 },
        });
        expect(result.findings.map((item) => item.location.path)).toEqual([
          "baseline.json",
          "exceptions.json",
          "repository-policy.json",
        ]);
        for (const item of result.findings) {
          expect(item).toMatchObject({
            disposition: "active",
            effectiveSeverity: "error",
            evidence: { identity: `${state}-rule` },
            kind: "integrity",
            ruleId: id,
          });
          expect(item.matchedRecord).toBeUndefined();
        }
        expect(JSON.stringify(result)).not.toContain("private details");
      }
    },
  );
  it.each(["unknown", "unimplemented"])(
    "fails %s applicable rules",
    async (state) => {
      const options = fixture(false);
      const rule = options.effectivePolicy.rules.find(
        (r) => r.ruleId === ruleId,
      );
      if (!rule) throw new Error("Missing fixture rule");
      Object.assign(rule, { defaultSeverity: "error", lifecycle: "error" });
      if (state === "unknown") rule.ruleId = "crux/code/unknown";
      else rule.implementation.capabilities.push("missing");
      expect(await checkFutureRequirement(options, checkCode)).toMatchObject({
        evidence: { identity: rule.aspect },
        kind: "integrity",
        ruleId: rule.ruleId,
        state,
      });
    },
  );
  it("rejects unauthorized writers", async () => {
    const options = fixture(false);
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
    expect(await checkFutureRequirement(options, fixCode)).toMatchObject({
      evidence: { identity: rule.aspect },
      fixStatus: "not-fixable",
      ruleId,
      state: "unimplemented",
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
    const options = fixture(false);
    const rule = options.effectivePolicy.rules.find(
      (item) => item.ruleId === ruleId,
    );
    if (!rule) throw new Error("Missing fixture rule");
    rule.suppressionFormIds.push("unknown");
    expect(await checkFutureRequirement(options, checkCode)).toMatchObject({
      disposition: "active",
      evidence: { identity: rule.aspect },
      kind: "integrity",
      ruleId,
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
