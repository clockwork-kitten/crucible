import catalog from "@clockwork-kitten/crux/vectors/crucible" with { type: "json" };
import { describe, expect, it } from "vitest";

import type { StaticFile } from "./config.js";

import { generateConfig } from "./config.js";
import { runStatic } from "./index.js";

function source(path: string, content: string): StaticFile {
  return { content, fileClass: "source", path };
}

describe("published Crux static vectors", () => {
  it.each(catalog.vectors)("$vectorId", async (vector) => {
    const { content, path } = vector.fixture;
    const output = await runStatic([source(path, content)], {
      disabled: ["prettier", "typescript", "knip", "architecture"],
    });
    expect(
      output.some((item) => vector.ruleIds.includes(item.code))
        ? "fail"
        : "pass",
    ).toBe(vector.expectedOutcome);
    expect(output.map((item) => item.code)).not.toContain("syntax");
  });
});

describe("generated static checks", () => {
  it("resolves only imported snapshot JSON and checks its inferred types", async () => {
    const result = await runStatic(
      [
        source(
          "src/index.ts",
          'import data from "./data.json";\nexport const count: number = data.count;\n',
        ),
        source("src/data.json", '{"count": 3}'),
        source("src/unreferenced.json", "not JSON"),
      ],
      { disabled: ["prettier", "knip"] },
    );
    expect(result).toEqual([]);
  });
  it("reports missing JSON even when the file exists in the working directory", async () => {
    const result = await runStatic(
      [
        source(
          "src/index.ts",
          'import data from "../package.json";\nexport default data;\n',
        ),
      ],
      { disabled: ["prettier", "knip"] },
    );
    expect(result).toMatchObject([
      { code: "TS2307", path: "src/index.ts", tool: "typescript" },
    ]);
  });
  it("uses JSON values for type checking rather than treating imports as any", async () => {
    const result = await runStatic(
      [
        source(
          "src/index.ts",
          'import data from "./data.json";\nexport const count: number = data.count;\n',
        ),
        source("src/data.json", '{"count": "three"}'),
      ],
      { disabled: ["prettier", "knip"] },
    );
    expect(result).toMatchObject([
      { code: "TS2322", path: "src/index.ts", tool: "typescript" },
    ]);
  });
  it("normalizes unordered policy inputs", () => {
    expect(
      JSON.stringify(generateConfig({ forbiddenTerms: ["z", "a", "a"] })),
    ).toBe(JSON.stringify(generateConfig({ forbiddenTerms: ["a", "z"] })));
  });
  it("compares normalized output in both input orders", async () => {
    const files: StaticFile[] = [
      source(
        "src/index.ts",
        'import "./private/db";\n/** banned */\nexport const value:any = 1;\nconst n: string = 1;\n',
      ),
      source("src/private/db.ts", "export const unused = 1;\n"),
      source("src/unused.ts", "export {};\n"),
      { content: "var bad=1", fileClass: "documentation", path: "guide.ts" },
      source("README.md", " # bad"),
      source("vendor/example.ts", "var bad=1"),
    ];
    const options = {
      forbiddenImports: ["src/private"],
      forbiddenTerms: ["banned"],
    };
    const result = await runStatic(files, options);
    expect(result).toEqual(await runStatic(files.toReversed(), options));
    expect(
      result.map(({ code, column, line, path, tool }) => [
        tool,
        path,
        code,
        line,
        column,
      ]),
    ).toEqual([
      ["eslint", "src/index.ts", "crux/code/no-explicit-any", 3, 20],
      ["prettier", "src/index.ts", "format", 1, 1],
      ["knip", "src/private/db.ts", "exports", 1, 14],
      ["knip", "src/unused.ts", "files", 1, 1],
      ["typescript", "src/index.ts", "TS2322", 4, 7],
      ["typescript", "src/index.ts", "TS6133", 4, 7],
      ["architecture", "src/index.ts", "forbidden-import", 1, 8],
      ["comments", "src/index.ts", "forbidden-term", 2, 1],
    ]);
  }, 30_000);
  it("does not load executable configs or honor inline suppressions", async () => {
    const trap = 'throw new Error("executed");\n';
    const files: StaticFile[] = [
      "eslint.config.js",
      "prettier.config.js",
      "knip.ts",
      "plugin.js",
    ].map((path) => ({ content: trap, fileClass: "tool-config", path }));
    files.push(
      source(
        "src/index.ts",
        `/* eslint-disable */\nvar value = "banned";\n${trap}`,
      ),
    );
    const result = await runStatic(files, {
      disabled: ["typescript"],
      forbiddenTerms: ["banned"],
    });
    expect(result.map((item) => item.code)).toEqual(["crux/code/no-var"]);
  }, 30_000);
  it("checks literal dependency edges and real comments, not string contents", async () => {
    const output = await runStatic(
      [
        source(
          "src/module.ts",
          [
            'export * from "blocked/sub";',
            'void import("blocked");',
            'require("blocked");',
            'const text = "// restricted";',
            'import "blocked-neighbor";',
            "// restricted",
            'type T = import("blocked/sub").T;',
            'type U = typeof import("blocked");',
            'type V = import("blocked-neighbor").V;',
          ].join("\n"),
        ),
      ],
      {
        disabled: ["eslint", "typescript", "prettier", "knip"],
        forbiddenImports: ["blocked"],
        forbiddenTerms: ["restricted"],
      },
    );
    expect(output.map((item) => [item.tool, item.line])).toEqual([
      ["architecture", 1],
      ["architecture", 2],
      ["architecture", 3],
      ["architecture", 7],
      ["architecture", 8],
      ["comments", 6],
    ]);
    expect(JSON.stringify(output)).not.toMatch(/blocked|restricted/);
  });
  it("makes unsupported overlays and malformed input visible", async () => {
    const output = await runStatic(
      [source("src/page.astro", "<p/>"), source("src/bad.ts", "let = ;")],
      { disabled: ["typescript", "architecture", "knip"] },
    );
    expect(output.map((item) => item.code)).toEqual([
      "syntax",
      "unsupported-astro",
      "syntax",
      "unsupported-format",
    ]);
  });
  it("rejects paths outside the snapshot and duplicate entries", async () => {
    await expect(runStatic([source("../escape.ts", "")])).rejects.toThrow(
      "snapshot path",
    );
    const file = source("src/index.ts", "");
    await expect(runStatic([file, file])).rejects.toThrow("snapshot path");
  });
  it.each([
    ["src/Button.ts", "src/button.ts"],
    ["Src/a.ts", "src/b.ts"],
    ["src/lib.ts", "src/LIB.ts/index.ts"],
    ["src/caf\u00E9.ts", "src/cafe\u0301.ts"],
  ])("rejects nonportable paths %s and %s before analysis", async (a, b) => {
    const files = [source(a, ""), source(b, "")];
    for (const input of [files, files.toReversed()]) {
      await expect(
        runStatic(input, {
          disabled: [
            "eslint",
            "prettier",
            "typescript",
            "knip",
            "architecture",
            "comments",
          ],
        }),
      ).rejects.toThrow("snapshot path");
    }
  });
});
