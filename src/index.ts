import type {
  Baseline,
  EngineManifest,
  EngineResult,
  ExceptionLedger,
  Policy,
  PolicyLock,
  RepositoryPolicy,
} from "@clockwork-kitten/crux/types";

import catalog from "@clockwork-kitten/crux/vectors/crucible" with { type: "json" };

import type { StaticFile } from "./static/config.js";

import metadata from "../package.json" with { type: "json" };
import { basePolicyHash, hash, valid } from "./contracts.js";
import { evaluate } from "./result.js";
import { implementedRuleIds } from "./static/config.js";

const registryUrl = "https://registry.npmjs.org/";
const peer = {
  integrity:
    "sha512-7NWduVMDLxX1eO4iNj7B412fzJpgIEMKvzVWKGEu/vDQB8gUpayGPi4RCLU9dfAVhqCBNAHduU5UmXth1NYlbA==",
  name: "@clockwork-kitten/crux",
  registryUrl,
  version: metadata.peerDependencies["@clockwork-kitten/crux"],
} as const;
const schemaVersion = "1.0.0";

/** One resolved repository snapshot. Null explicitly requests unlocked default-policy diagnostics. */
export type CodeOptions = {
  baseline?: Baseline;
  effectivePolicy: Policy;
  engineIntegrity: string;
  environment: EngineResult["environment"];
  exceptions?: ExceptionLedger;
  files: readonly StaticFile[];
  lock: null | PolicyLock;
  repository: EngineResult["repository"];
  /** Normalized repository-config glossary entries already included in effectivePolicy. */
  repositoryGlossary?: Policy["studioGlossary"];
  repositoryPolicy?: RepositoryPolicy;
  runId: string;
  scope: EngineResult["scope"];
};

/** Check owned static rules without discovering configuration or running adopter code. */
export async function checkCode(options: CodeOptions): Promise<EngineResult> {
  return run(options, "check");
}

/** Report residual findings. No published Crucible rule authorizes a write. */
export async function fixCode(options: CodeOptions): Promise<EngineResult> {
  return run(options, "fix");
}

/** Return a fresh declaration of actual adapter coverage, not policy promotion. */
export function getManifest(): EngineManifest & { manifestHash: string } {
  const declaration = {
    capabilities: ["typescript-analysis"],
    commandClasses: ["executing", "fix", "static"],
    compatibleSchemaMajors: {
      policy: [1],
      profile: [1],
      result: [1],
      rule: [1],
      suppression: [1],
    },
    engine: "crucible",
    fixerFileClasses: [],
    implementedRuleIds: [...implementedRuleIds],
    package: {
      integrity: null,
      name: metadata.name,
      version: metadata.version,
    },
    schemaVersion,
    supportedResultMinors: { "1": [0] },
    vectorCoverageIds: catalog.vectors
      .filter((v) => v.ruleIds.every((id) => implementedRuleIds.includes(id)))
      .map((v) => v.vectorId)
      .toSorted(),
  };
  const manifest = { ...declaration, manifestHash: hash(declaration) };
  if (!valid.manifest(manifest)) throw new Error("Invalid Crucible manifest");
  return manifest;
}

function compatible(
  options: CodeOptions,
  result: EngineResult,
  lock: PolicyLock,
): boolean {
  const { canon, conform, crucible, crux, tools } = lock.components;
  const components = [crux, crucible, canon, conform, ...tools];
  const capabilities = [
    ...new Set(components.flatMap((c) => c.capabilities)),
  ].toSorted();
  const inputs = new Map<string, string>([["base-policy", basePolicyHash]]);
  if (options.repositoryGlossary)
    inputs.set("repository-config", hash(options.repositoryGlossary));
  if (options.repositoryPolicy)
    inputs.set("repository-policy", hash(options.repositoryPolicy));
  if (options.exceptions)
    inputs.set("exception-ledger", hash(options.exceptions));
  return (
    lock.schemaVersion === schemaVersion &&
    Object.values(lock.schemaMajors).every((major) => major === 1) &&
    hash(lock.policyPackage) === hash(peer) &&
    hash(crux.package) === hash(peer) &&
    hash(lock.environment) === hash(result.environment) &&
    crucible.package.version === metadata.version &&
    crucible.package.integrity === options.engineIntegrity &&
    crucible.manifestHash === result.engine.manifestHash &&
    hash(crucible.capabilities.toSorted()) ===
      hash(getManifest().capabilities) &&
    hash(capabilities) === hash(lock.capabilities.toSorted()) &&
    new Set(components.map((c) => c.componentId)).size === components.length &&
    new Set(components.map((c) => c.package.name)).size === components.length &&
    components.every(
      (c) =>
        c.package.registryUrl === registryUrl &&
        /^sha512-[A-Za-z0-9+/]{86}==$/.test(c.package.integrity),
    ) &&
    lock.effectivePolicyHash === result.effectivePolicyHash &&
    lock.effectivePolicyInputs.length === inputs.size &&
    new Set(lock.effectivePolicyInputs.map((input) => input.kind)).size ===
      inputs.size &&
    lock.effectivePolicyInputs.every(
      ({ contentHash, inputId, kind }, index, all) =>
        (index === 0 || all[index - 1].inputId < inputId) &&
        inputs.get(kind) === contentHash,
    )
  );
}

async function run(
  input: CodeOptions,
  command: "check" | "fix",
): Promise<EngineResult> {
  const options = structuredClone(input);
  const {
    baseline,
    effectivePolicy,
    environment,
    exceptions,
    files,
    lock,
    repository,
    repositoryGlossary,
    repositoryPolicy,
    runId,
    scope,
  } = options;
  if (
    !valid.policy(effectivePolicy) ||
    (lock !== null && !valid.lock(lock)) ||
    !Array.isArray(files) ||
    (repositoryGlossary !== undefined && !valid.glossary(repositoryGlossary)) ||
    (repositoryPolicy !== undefined && !valid.repository(repositoryPolicy)) ||
    (exceptions !== undefined && !valid.exceptions(exceptions)) ||
    (baseline !== undefined && !valid.baseline(baseline))
  )
    throw new TypeError("Invalid Crux inputs");
  const effectivePolicyHash = hash(
    repositoryPolicy || exceptions
      ? {
          effectivePolicy,
          ...(repositoryPolicy && { repositoryPolicy }),
          ...(exceptions && { exceptions }),
        }
      : effectivePolicy,
  );
  const result: EngineResult = {
    bundleId: lock?.bundleId ?? "unlocked",
    classification: "fail",
    command,
    completionState: "complete",
    counts: {
      error: 0,
      failing: 0,
      info: 0,
      reviewRequired: 0,
      total: 0,
      warning: 0,
    },
    effectivePolicyHash,
    engine: {
      integrity: options.engineIntegrity,
      manifestHash: getManifest().manifestHash,
      name: "crucible",
      package: "@clockwork-kitten/crucible",
      version: metadata.version,
    },
    environment,
    findings: [],
    policyPackage: { ...peer },
    profile: lock?.repository.profile ?? "static",
    repository,
    runId,
    schemaVersion,
    scope,
  };
  if (
    !valid.result(result) ||
    (scope.kind === "paths" && scope.paths.length === 0) ||
    (scope.kind === "change" && !repository.baseRevision) ||
    scope.paths.some(
      (path) =>
        path.normalize() !== path || path.includes("//") || path.includes(":"),
    ) ||
    files.some(
      (file) =>
        typeof file.content !== "string" ||
        typeof file.path !== "string" ||
        file.path.length > 4096 ||
        file.path.normalize() !== file.path ||
        !["documentation", "source", "test", "tool-config"].includes(
          file.fileClass,
        ),
    )
  )
    throw new TypeError("Invalid run metadata or snapshot");
  scope.paths = scope.paths.toSorted();
  if (
    ![24, 26].includes(environment.nodeMajor) ||
    environment.nodeMajor !== Number(process.versions.node.split(".")[0]) ||
    environment.operatingSystem !== process.platform ||
    process.versions.bun !== undefined ||
    !["darwin", "linux"].includes(environment.operatingSystem) ||
    environment.verdictRuntime !== "node" ||
    !["bun.lock", "package-lock.json"].includes(environment.packageManagerLock)
  )
    result.completionState = "unsupported";
  else if (
    [
      effectivePolicy,
      ...effectivePolicy.rules,
      ...effectivePolicy.profiles,
      ...effectivePolicy.suppressions,
      repositoryPolicy,
      exceptions,
      baseline,
    ].some((artifact) => artifact && artifact.schemaVersion !== schemaVersion)
  )
    result.completionState = "compatibility-failure";
  else if (!lock)
    result.completionState =
      effectivePolicyHash === basePolicyHash && !baseline && !repositoryGlossary
        ? "unlocked"
        : "integrity-failure";
  else if (compatible(options, result, lock)) {
    await evaluate(options, lock, result);
  } else {
    result.completionState = "compatibility-failure";
  }
  if (!valid.result(result))
    throw new Error(
      `Invalid engine result: ${JSON.stringify(valid.result.errors)}`,
    );
  return result;
}
