import * as parser from "@typescript-eslint/parser";
import { Linter } from "eslint";
import { createHash } from "node:crypto";
import { check } from "prettier";

import type {
  Config,
  Diagnostic,
  StaticFile,
  StaticOptions,
} from "./config.js";

import { coreRules, generateConfig } from "./config.js";
import { checkKnip } from "./knip.js";
import { checkTypes } from "./typescript.js";

const script = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const formats = new Map([
  ["css", "css"],
  ["html", "html"],
  ["json", "json"],
  ["jsonc", "jsonc"],
  ["scss", "scss"],
  ["yaml", "yaml"],
  ["yml", "yaml"],
]);

/** Run generated checks on a classified snapshot. Diagnostics are not policy verdicts. */
export async function runStatic(
  files: readonly StaticFile[],
  options: StaticOptions = {},
): Promise<Diagnostic[]> {
  const config = generateConfig(options);
  const input = snapshot(files);
  const sources = input.filter((file) => script.test(file.path));
  const findings: Diagnostic[] = [];
  if (config.order.includes("eslint") || config.order.includes("comments")) {
    for (const file of sources)
      findings.push(...lint(file, config, options.anchors));
    if (config.order.includes("eslint")) {
      for (const file of input.filter((file) => file.path.endsWith(".astro"))) {
        findings.push({
          code: "unsupported-astro",
          column: 1,
          line: 1,
          path: file.path,
          tool: "eslint",
        });
      }
    }
  }
  if (config.order.includes("prettier")) {
    for (const file of input) findings.push(...(await format(file, config)));
  }
  if (config.order.includes("knip"))
    findings.push(
      ...checkKnip(
        sources.filter((file) => file.fileClass !== "tool-config"),
        config,
      ),
    );
  if (
    sources.length > 0 &&
    (config.order.includes("typescript") ||
      config.order.includes("architecture"))
  ) {
    const json = input.filter((file) => file.path.endsWith(".json"));
    findings.push(...checkTypes(sources, json, config));
  }
  return findings.toSorted(
    (a, b) =>
      config.order.indexOf(a.tool) - config.order.indexOf(b.tool) ||
      compare(a.path, b.path) ||
      a.line - b.line ||
      a.column - b.column ||
      compare(a.code, b.code),
  );
}

export function snapshot(files: readonly StaticFile[]): StaticFile[] {
  const seen = new Map<string, string>();
  return files
    .filter((file) => {
      const parts = file.path.split("/");
      // Track directory spelling as well as leaves before Knip touches the host filesystem.
      let prefix = "";
      for (const [index, part] of parts.entries()) {
        if (!part || part === "." || part === ".." || /[\\:\0]/.test(part))
          throw new Error("Invalid snapshot path");
        prefix += part;
        const key = prefix.normalize("NFD").toUpperCase();
        const directory = index < parts.length - 1;
        if (directory) prefix += "/";
        const previous = seen.get(key);
        if (previous !== undefined && (!directory || previous !== prefix))
          throw new Error("Duplicate or nonportable snapshot path");
        seen.set(key, prefix);
      }
      return (
        file.fileClass !== "documentation" &&
        !/\.(?:md|mdx|markdown)$/i.test(file.path) &&
        parts.at(-1) !== "llms.txt" &&
        !parts.some((part) =>
          ["generated", "node_modules", "vendor"].includes(part),
        )
      );
    })
    .toSorted((a, b) => compare(a.path, b.path));
}

function compare(left: string, right: string) {
  return left < right ? -1 : Number(left > right);
}

async function format(file: StaticFile, config: Config): Promise<Diagnostic[]> {
  const extension = file.path.split(".").at(-1) ?? "";
  const scriptParser = extension.includes("t") ? "typescript" : "babel";
  const parser = script.test(file.path) ? scriptParser : formats.get(extension);
  const location = {
    column: 1,
    line: 1,
    path: file.path,
    tool: "prettier",
  } as const;
  if (!parser) return [{ ...location, code: "unsupported-format" }];
  try {
    return (await check(file.content, {
      ...config.prettier,
      parser,
      plugins: [],
    }))
      ? []
      : [{ ...location, code: "format" }];
  } catch (error) {
    if (error instanceof SyntaxError) return [{ ...location, code: "syntax" }];
    throw new Error("Static formatting failed", { cause: error });
  }
}

function lint(file: StaticFile, config: Config, anchors = false): Diagnostic[] {
  const linter = new Linter();
  const messages = linter.verify(
    file.content,
    {
      files: ["**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}"],
      languageOptions: {
        parser,
        parserOptions: {
          ecmaFeatures: { jsx: true },
          project: false,
          projectService: false,
        },
      },
      rules: config.order.includes("eslint") ? config.eslint : {},
    },
    { allowInlineConfig: false, filename: file.path },
  );
  const findings: Diagnostic[] = messages.map((message) => {
    if (message.fatal)
      return {
        code: "syntax",
        column: message.column,
        line: message.line,
        path: file.path,
        tool: config.order.includes("eslint") ? "eslint" : "comments",
      };
    const id =
      message.ruleId === "no-restricted-syntax"
        ? message.message
        : coreRules.get(message.ruleId ?? "");
    if (!id) throw new Error("Unexpected static lint diagnostic");
    const anchor = anchors
      ? structuralAnchor(linter.getSourceCode(), message)
      : undefined;
    return {
      ...(anchor && { anchor }),
      code: `crux/code/${id}`,
      column: message.column,
      line: message.line,
      path: file.path,
      tool: "eslint",
    };
  });
  if (
    config.order.includes("comments") &&
    !messages.some((message) => message.fatal)
  ) {
    for (const comment of linter.getSourceCode().getAllComments()) {
      if (config.forbiddenTerms.some((term) => comment.value.includes(term))) {
        if (!comment.loc) throw new Error("Comment missing parser location");
        findings.push({
          code: "forbidden-term",
          column: comment.loc.start.column + 1,
          line: comment.loc.start.line,
          path: file.path,
          tool: "comments",
        });
      }
    }
  }
  return findings;
}

function structuralAnchor(
  source: ReturnType<Linter["getSourceCode"]>,
  message: Linter.LintMessage,
): string {
  const index = source.getIndexFromLoc({
    column: message.column - 1,
    line: message.line,
  });
  const node = source.getNodeByRangeIndex(index);
  if (!node) throw new Error("Missing diagnostic anchor");
  const parent = source.getAncestors(node).at(-1);
  const tokens = source.getTokens(
    parent && parent.type !== "Program" ? parent : node,
  );
  return createHash("sha256")
    .update(JSON.stringify(tokens.map((token) => token.value)))
    .digest("hex");
}
