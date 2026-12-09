import type {
  EngineManifest,
  EngineResult,
  Policy,
  PolicyLock,
} from "@clockwork-kitten/crux/types";

import packageMetadata from "../package.json" with { type: "json" };

const ENGINE_MANIFEST_SCHEMA_VERSION = "1.0.0";
const PACKAGE_NAME = "@clockwork-kitten/crucible";
const CRUX_SCHEMA_MAJOR = 1;
const RESULT_SCHEMA_MAJOR = 1;
const RESULT_SCHEMA_MINOR = 0;
const STATIC_COMMAND_CLASS = "static";

/** Explicit Crux inputs supplied by the caller for a single repository. */
export type CodeOptions = {
  effectivePolicy: Policy;
  lock: PolicyLock;
};

/** The bootstrap package cannot yet evaluate code; it never returns a passing result. */
export async function checkCode(options: CodeOptions): Promise<EngineResult> {
  void options;
  throw new Error("Crucible code checks are not implemented in this skeleton.");
}

/** The bootstrap package cannot yet modify code. */
export async function fixCode(options: CodeOptions): Promise<EngineResult> {
  void options;
  throw new Error("Crucible code fixes are not implemented in this skeleton.");
}

/** Describe the engine surface implemented by this package version. */
export function getManifest(): EngineManifest {
  return {
    capabilities: [],
    commandClasses: [STATIC_COMMAND_CLASS],
    compatibleSchemaMajors: {
      policy: [CRUX_SCHEMA_MAJOR],
      profile: [CRUX_SCHEMA_MAJOR],
      result: [RESULT_SCHEMA_MAJOR],
      rule: [CRUX_SCHEMA_MAJOR],
      suppression: [CRUX_SCHEMA_MAJOR],
    },
    engine: "crucible",
    fixerFileClasses: [],
    implementedRuleIds: [],
    manifestHash: null,
    package: {
      integrity: null,
      name: PACKAGE_NAME,
      version: packageMetadata.version,
    },
    schemaVersion: ENGINE_MANIFEST_SCHEMA_VERSION,
    supportedResultMinors: {
      [RESULT_SCHEMA_MAJOR]: [RESULT_SCHEMA_MINOR],
    },
    vectorCoverageIds: [],
  };
}
