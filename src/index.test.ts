import { describe, expect, it } from "vitest";

import type { CodeOptions } from "./index.js";

import { checkCode, fixCode, getManifest } from "./index.js";

describe("bootstrap API", () => {
  it("does not claim an engine manifest", () => {
    expect(getManifest).toThrow(/not implemented/);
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
