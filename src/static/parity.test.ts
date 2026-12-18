import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import metadata from "../../package.json" with { type: "json" };
import artifact from "../../test/parity/standards-p02.json" with { type: "json" };
import { generateConfig } from "./config.js";
import { runStatic } from "./index.js";

const legacy = "50f290ddce8984ace6f9c7a5e161242f9ee4b0e5";
const { dependencies } = metadata;
const rawBytes = 272_327;
const surfaces = [
  "config-resolution",
  "eslint-astro",
  "eslint-base",
  "execution-candidates",
  "exits",
  "knip-base",
  "prettier-astro",
  "prettier-base",
  "tool-ordering",
  "typescript-base",
] as const;
type Denominator = {
  goldens: Record<string, References>;
  p01Inventory: { legacyHeadSha: string };
  requiredIntentionalDifferenceReferences: string[];
  requiredP01References: string[];
};
type References = {
  intentionalDifferenceReferences?: string[];
  p01References: string[];
};
type Surface = (typeof surfaces)[number];

function readArtifact() {
  expect(artifact).toMatchObject({
    format: "standards-p02-v1",
    gzipSha256:
      "06eb4c7b37b6405f3f870b19bdb6691b463ace98b8af9a62c2e7d6c8c0cbad84",
    legacyInput: legacy,
    reviewedHead: "dffaa45438077c4284f7f2ba288dbc75047bec65",
    sha256: "b41685ffcb40b058ee016e30c1fd248cb8eecbb34b4aecf9857e03d9af19f383",
    squashMerge: "9c4e1cced2ecb88f176d3e1ecb18210fd100a20d",
  });
  const compressed = Buffer.from(artifact.gzipBase64, "base64");
  expect(sha256(compressed)).toBe(artifact.gzipSha256);
  const raw = gunzipSync(compressed, { maxOutputLength: rawBytes });
  expect(raw.length).toBe(rawBytes);
  expect(sha256(raw)).toBe(artifact.sha256);
  const files = new Map<string, string>(
    Object.entries(JSON.parse(raw.toString("utf8"))),
  );
  expect(
    Object.fromEntries([...files].map(([path, text]) => [path, sha256(text)])),
  ).toEqual(artifact.fileSha256);
  return (path: string) => {
    const text = files.get(path);
    if (text === undefined) throw new Error(`Missing P02 data: ${path}`);
    return text;
  };
}

function sha256(value: Buffer | string) {
  return createHash("sha256").update(value).digest("hex");
}

const read = readArtifact();
const denominator: Denominator = JSON.parse(
  read("characterization/denominator.json"),
);
const config = generateConfig();

// Interpret only the fields under comparison, after verifying the immutable payload.
function golden<T>(surface: Surface): T {
  const name = `${surface}.json`;
  const record: References & { normalized: T; p01Inventory: unknown } =
    JSON.parse(read(`characterization/goldens/${name}`));
  expect(record.p01Inventory).toEqual(denominator.p01Inventory);
  expect({
    intentionalDifferenceReferences:
      record.intentionalDifferenceReferences ?? [],
    p01References: record.p01References,
  }).toEqual(denominator.goldens[name]);
  return record.normalized;
}

const script = {
  content: "var value:any = 1;\n",
  fileClass: "source",
  path: "src/index.ts",
} as const;
const astro = {
  content: "<p/>",
  fileClass: "source",
  path: "src/page.astro",
} as const;

describe("published P02 evidence (differences are not parity)", () => {
  it("covers the exact denominator and both citation sets", () => {
    const ledger = readFileSync(
      new URL("../../docs/static-parity.md", import.meta.url),
      "utf8",
    );
    for (const id of denominator.requiredP01References)
      expect(ledger).toContain(`\`${id}\``);
    expect(denominator.p01Inventory.legacyHeadSha).toBe(legacy);
    expect(Object.keys(denominator.goldens).toSorted()).toEqual(
      surfaces.map((surface) => `${surface}.json`),
    );
    const rows = Object.values(denominator.goldens);
    expect(
      [...new Set(rows.flatMap((row) => row.p01References))].toSorted(),
    ).toEqual(denominator.requiredP01References.toSorted());
    expect(
      [
        ...new Set(
          rows.flatMap((row) => row.intentionalDifferenceReferences ?? []),
        ),
      ].toSorted(),
    ).toEqual(denominator.requiredIntentionalDifferenceReferences.toSorted());
  });
  it("eslint-base: compares overlapping errors, not plugin parity", async () => {
    const base = golden<{
      config: { rules?: Record<string, unknown> }[];
      dependencyVersions: { eslint: string };
    }>("eslint-base");
    const rules = Object.fromEntries(
      base.config.flatMap((block) => Object.entries(block.rules ?? {})),
    );
    expect(rules).toMatchObject({
      "@typescript-eslint/no-explicit-any": "error",
      eqeqeq: ["error", "always"],
      "no-var": "error",
      "prefer-const": "error",
    });
    expect(dependencies.eslint).not.toBe(base.dependencyVersions.eslint);
    const output = await runStatic(
      [{ ...script, content: script.content + "let a = value == 1;" }],
      { disabled: ["prettier", "typescript", "knip", "architecture"] },
    );
    expect(output.map((item) => item.code)).toEqual([
      "crux/code/no-var",
      "crux/code/no-explicit-any",
      "crux/code/prefer-const",
      "crux/code/strict-equality",
    ]);
  });
  it("eslint-astro and prettier-astro: reject both plugin overlays", async () => {
    expect(golden("eslint-astro")).toMatchObject({
      config: expect.arrayContaining([
        expect.objectContaining({ name: "astro/recommended" }),
      ]),
    });
    expect(golden("prettier-astro")).toMatchObject({
      config: {
        overrides: [{ files: "*.astro", options: { parser: "astro" } }],
        plugins: ["prettier-plugin-astro"],
      },
    });
    const result = await runStatic([astro]);
    expect(result.map((item) => [item.tool, item.code])).toEqual([
      ["eslint", "unsupported-astro"],
      ["prettier", "unsupported-format"],
    ]);
  });
  it("prettier-base: same options, different binary", async () => {
    const base = golden<{
      config: object;
      dependencyVersions: { prettier: string };
    }>("prettier-base");
    expect(config.prettier).toEqual(base.config);
    expect(dependencies.prettier).not.toBe(base.dependencyVersions.prettier);
    expect(
      await runStatic([script], {
        disabled: ["eslint", "typescript", "knip", "architecture", "comments"],
      }),
    ).toMatchObject([{ code: "format" }]);
  });
  it("typescript-base: preserves every pinned compiler option and version", () => {
    const base = golden<{
      config: { compilerOptions: object };
      dependencyVersions: { typescript: string };
    }>("typescript-base");
    expect(config.typescript).toMatchObject(base.config.compilerOptions);
    expect(dependencies.typescript).toBe(base.dependencyVersions.typescript);
  });
  it("knip-base: replaces the dependency gate with a script projection", async () => {
    const base = golden<{
      config: object;
      dependencyVersions: { knip: string };
    }>("knip-base");
    expect(base.config).toMatchObject({
      ignoreBinaries: [],
      ignoreDependencies: [],
    });
    expect(config.knip).not.toEqual(base.config);
    expect(dependencies.knip).not.toBe(base.dependencyVersions.knip);
    expect(
      await runStatic([script, { ...script, path: "src/unused.ts" }], {
        disabled: [
          "eslint",
          "prettier",
          "typescript",
          "architecture",
          "comments",
        ],
      }),
    ).toMatchObject([{ code: "files", path: "src/unused.ts" }]);
  }, 30_000);
  it("config-resolution: matches tool switches but does not discover either fixture", async () => {
    const resolution = golden<{
      bareCodeBlock: object;
      customCodeBlock: object;
      loadedConfigForms: { jsonc: { tsconfig: string } };
    }>("config-resolution");
    const switches = ({ order }: ReturnType<typeof generateConfig>) => ({
      eslint: order.includes("eslint"),
      knip: order.includes("knip"),
      prettier: order.includes("prettier"),
      typecheck: order.includes("typescript"),
    });
    expect(resolution.bareCodeBlock).toMatchObject(switches(config));
    expect(resolution.customCodeBlock).toMatchObject(
      switches(
        generateConfig({
          disabled: ["eslint", "knip", "prettier", "typescript"],
        }),
      ),
    );
    const json = read("fixtures/conform.config.json");
    const jsonc = read("fixtures/conform.config.jsonc");
    expect(JSON.parse(json)).toEqual({ code: {} });
    expect(jsonc).toContain(resolution.loadedConfigForms.jsonc.tsconfig);
    const options = {
      disabled: ["knip", "architecture"],
    } as const;
    const expected = await runStatic([script], options);
    for (const [path, content] of [
      ["conform.config.json", json],
      ["conform.config.jsonc", jsonc],
    ]) {
      const result = await runStatic(
        [script, { content, fileClass: "tool-config", path }],
        options,
      );
      expect(result.filter((item) => item.path === script.path)).toEqual(
        expected,
      );
    }
  }, 30_000);
  it("tool-ordering: matches the default code-check sequence only", () => {
    const order = golden<{ default: { check: string[] } }>("tool-ordering");
    expect(
      config.order
        .slice(0, 4)
        .map((name) => (name === "typescript" ? "typecheck" : name)),
    ).toEqual(order.default.check);
  });
  it("exits: returns diagnostics or rejects, not legacy CLI exit codes", async () => {
    expect(golden("exits")).toMatchObject({
      check: { codeFailure: 1, invocationError: 2, pass: 0 },
      fix: { residueIsReportedButNonFailing: 0 },
    });
    expect(await runStatic([])).toEqual([]);
    expect(await runStatic([astro])).not.toHaveLength(0);
    await expect(runStatic([astro, astro])).rejects.toThrow("snapshot path");
  });
  it("execution-candidates: accounts for every legacy candidate without loading one", () => {
    const { candidates } = golden<{
      candidates: { candidateKind: string; p01Reference: string }[];
    }>("execution-candidates");
    const observed = new Map(
      candidates.map((item) => [item.p01Reference, item.candidateKind]),
    );
    expect([...observed.keys()].toSorted()).toEqual(
      denominator.goldens["execution-candidates.json"].p01References.toSorted(),
    );
    for (const name of config.order.slice(0, 4)) {
      const tool = name === "typescript" ? "typecheck" : name;
      expect(observed.get(`adapter.code.${tool}`)).toBe("executing");
      const base = name === "typescript" ? "tsconfig" : name;
      expect(observed.get(`artifact.config.${base}.base`)).toBe(
        name === "eslint" ? "executing" : "static",
      );
    }
    expect(
      candidates
        .filter((candidate) => candidate.candidateKind === "static")
        .map((candidate) => candidate.p01Reference),
    ).toEqual([
      "artifact.config.prettier.base",
      "artifact.config.tsconfig.base",
      "artifact.config.knip.base",
      "config.discovery.conform.config.jsonc",
      "config.discovery.conform.config.json",
    ]);
    const serialized = JSON.stringify(config);
    expect(JSON.parse(serialized)).toEqual(config);
  });
});
