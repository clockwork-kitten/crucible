import type { EngineManifest } from "@clockwork-kitten/crux/types";

import engineManifestSchema from "@clockwork-kitten/crux/schemas/engine-manifest" with { type: "json" };
import ruleSchema from "@clockwork-kitten/crux/schemas/rule" with { type: "json" };
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";

import type { CodeOptions } from "./index.js";

import packageMetadata from "../package.json" with { type: "json" };
import { checkCode, fixCode, getManifest } from "./index.js";

const ajv = new Ajv2020({ strict: false });
ajv.addSchema(ruleSchema);
const validateEngineManifest =
  ajv.compile<EngineManifest>(engineManifestSchema);

describe("bootstrap API", () => {
  it("reports the empty, non-enforcing engine manifest", () => {
    const manifest = getManifest();
    expect(manifest).toEqual({
      capabilities: [],
      commandClasses: [],
      compatibleSchemaMajors: {
        policy: [1],
        profile: [1],
        result: [1],
        rule: [1],
        suppression: [1],
      },
      engine: "crucible",
      fixerFileClasses: [],
      implementedRuleIds: [],
      manifestHash: null,
      package: {
        integrity: null,
        name: "@clockwork-kitten/crucible",
        version: packageMetadata.version,
      },
      schemaVersion: "1.0.0",
      supportedResultMinors: { "1": [0] },
      vectorCoverageIds: [],
    });
    expect(
      validateEngineManifest(manifest),
      JSON.stringify(validateEngineManifest.errors),
    ).toBe(true);
    expect(manifest.commandClasses).not.toContain("static");
  });
  it.each([
    ["check", checkCode],
    ["fix", fixCode],
  ] as const)(
    "%s explicitly fails instead of reporting a pass",
    async (_name, run) => {
      // No inputs are inspected until the engine is implemented.
      const options = {} as CodeOptions;
      await expect(run(options)).rejects.toThrow(/not implemented/);
    },
  );
});
