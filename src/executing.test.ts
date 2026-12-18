import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ExecutionOptions } from "./executing.js";

import { runCoverage, runTests } from "./executing.js";

const sample = `import test from "node:test";
function unused() {
  return 42;
}
test("sample", () => console.log("private output"));
`;

describe("executing adapters (fixture v1)", () => {
  let options: ExecutionOptions;
  beforeEach(async () => {
    const root = await mkdtemp(path.join(tmpdir(), "crucible-execution-"));
    options = { allowExecution: true, files: ["sample.mjs"], root };
    await writeFile(path.join(root, "sample.mjs"), sample);
  });
  afterEach(async () => {
    await rm(options.root, { force: true, recursive: true });
  });

  it("rejects untrusted calls and implicit discovery before loading config", async () => {
    const config = "config.mjs";
    await writeFile(
      path.join(options.root, config),
      `import {writeFileSync} from "node:fs"; writeFileSync("loaded", "yes");`,
    );
    await expect(
      Reflect.apply(runTests, undefined, [
        { ...options, allowExecution: false, config },
      ]),
    ).rejects.toThrow(/permission/);
    for (const files of [[], ["../outside"], ["*.mjs"]]) {
      await expect(runTests({ ...options, config, files })).rejects.toThrow();
    }
    await expect(runTests(options)).resolves.toMatchObject({ status: "pass" });
    await expect(
      readFile(path.join(options.root, "loaded")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("runs unique files serially in stable order and hashes declared and effective config", async () => {
    const config = "config.mjs";
    const source = "export default {testTimeoutMs: 5000};";
    await writeFile(path.join(options.root, config), source);
    for (const file of ["b.mjs", "a.mjs"]) {
      await writeFile(
        path.join(options.root, file),
        `import {appendFileSync} from "node:fs"; appendFileSync("order", "${file}");`,
      );
    }
    const result = await runTests({
      ...options,
      config,
      files: ["b.mjs", "a.mjs", "a.mjs"],
    });
    expect(await readFile(path.join(options.root, "order"), "utf8")).toBe(
      "a.mjsb.mjsa.mjsb.mjs",
    );
    const arguments_ = [
      "--test",
      "--test-concurrency=1",
      "--test-timeout=5000",
      "--",
      "a.mjs",
      "b.mjs",
    ];
    expect(result).toMatchObject({
      checkKind: "executing",
      status: "pass",
      tool: "tests",
    });
    expect(result.attempts[0]).toMatchObject({
      args: arguments_,
      effectiveHash: createHash("sha256")
        .update(JSON.stringify({ args: arguments_, timeoutMs: 60_000 }))
        .digest("hex"),
      sourceHash: createHash("sha256").update(source).digest("hex"),
    });
  });

  it("rejects invalid bounds and config rather than falling back to defaults", async () => {
    await expect(runTests({ ...options, timeoutMs: 0 })).rejects.toThrow(
      /timeout/,
    );
    await expect(
      runCoverage({ ...options, minimumLines: Number.NaN }),
    ).rejects.toThrow(/threshold/);
    const config = "config.mjs";
    await writeFile(
      path.join(options.root, config),
      "export default { testTimeoutMs: 5000, minimumLines: 0 };",
    );
    await expect(runTests({ ...options, config })).rejects.toThrow(
      /configuration/,
    );
  });

  it("rejects a fractional threshold rather than passing at the truncated percentage", async () => {
    await expect(
      runCoverage({ ...options, minimumLines: 40.5 }),
    ).rejects.toThrow(/threshold/);
  });

  it.each(["stdout", "stderr"])(
    "rejects numeric config noise on %s",
    async (stream) => {
      const config = "config.mjs";
      await writeFile(
        path.join(options.root, config),
        `process.${stream}.write("1"); export default {testTimeoutMs: 5000};`,
      );
      await expect(runTests({ ...options, config })).rejects.toThrow(
        /configuration/,
      );
    },
  );

  it("settles both deadlines even when a detached descendant holds stdout", async () => {
    const config = "config.mjs";
    await writeFile(
      path.join(options.root, config),
      `
      import { spawn } from "node:child_process";
      spawn(process.execPath, ["-e", "setTimeout(() => {}, 1500)"], {
        detached: true, stdio: ["ignore", "inherit", "ignore"]
      }).unref();
      export default {testTimeoutMs: 5000};
    `,
    );
    const start = performance.now();
    const result = await runTests({ ...options, config, timeoutMs: 300 });
    expect(result.status).toBe("timeout");
    expect(performance.now() - start).toBeLessThan(1400);
  });

  it.each([40, 41])(
    "matches direct Node coverage at %i percent",
    async (minimumLines) => {
      const direct = spawnSync(
        process.execPath,
        [
          "--test",
          "--experimental-test-coverage",
          `--test-coverage-lines=${minimumLines}`,
          "sample.mjs",
        ],
        { cwd: options.root },
      );
      expect(direct.status).toBe(minimumLines === 40 ? 0 : 1);
      const result = await runCoverage({ ...options, minimumLines });
      expect(result.status).toBe(direct.status === 0 ? "pass" : "fail");
      expect(result.attempts[0]).toMatchObject({
        code: direct.status,
        lines: [2, 5],
        tests: 1,
      });
      expect(JSON.stringify(result)).not.toContain("private output");
    },
  );

  it("reports divergent outcomes rather than accepting a passing retry", async () => {
    await writeFile(
      path.join(options.root, "sample.mjs"),
      `import {existsSync, writeFileSync} from "node:fs";
if (!existsSync("first")) { writeFileSync("first",""); throw new Error("first"); }`,
    );
    const result = await runTests(options);
    expect(result.status).toBe("non-reproducible");
    expect(result.attempts.map((attempt) => attempt.status)).toEqual([
      "fail",
      "pass",
    ]);
  });

  it("terminates a stalled process group on each attempt", async () => {
    await writeFile(
      path.join(options.root, "sample.mjs"),
      "setInterval(() => {}, 1000);",
    );
    await expect(
      runTests({ ...options, timeoutMs: 300 }),
    ).resolves.toMatchObject({ status: "timeout" });
  });
});
