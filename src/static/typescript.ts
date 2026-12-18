import path from "node:path";
import ts from "typescript";

import type { Config, Diagnostic, StaticFile } from "./config.js";

const root = "/snapshot/";

export function checkTypes(
  scripts: StaticFile[],
  json: StaticFile[],
  config: Config,
): Diagnostic[] {
  const roots = new Set(scripts.map((file) => root + file.path));
  const sources = new Map(
    [...scripts, ...json].map((file) => [root + file.path, file.content]),
  );
  const { errors, options } = ts.convertCompilerOptionsFromJson(
    config.typescript,
    root,
  );
  if (errors.length > 0) throw new Error("Invalid generated TypeScript config");
  const host = ts.createCompilerHost(options);
  const libs = path.dirname(ts.getDefaultLibFilePath(options));
  // Resolve only snapshot modules and the pinned compiler's standard library.
  const read = (name: string) =>
    path.dirname(name) === libs && /^lib\..*\.d\.ts$/.test(path.basename(name))
      ? ts.sys.readFile(name)
      : sources.get(name);
  host.getCurrentDirectory = () => root;
  host.fileExists = (name) => read(name) !== undefined;
  host.readFile = read;
  host.directoryExists = (name) =>
    name === libs ||
    [...sources.keys()].some((key) => key.startsWith(`${name}/`));
  host.getDirectories = () => [];
  host.realpath = (name) => name;
  host.getSourceFile = (name, language) => {
    const text = read(name);
    return text === undefined
      ? undefined
      : ts.createSourceFile(name, text, language);
  };
  const program = ts.createProgram([...roots], options, host);
  const findings: Diagnostic[] = [];
  if (config.order.includes("typescript")) {
    for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
      const { code, file, start } = diagnostic;
      if (!file || !sources.has(file.fileName))
        throw new Error(`Static TypeScript failure TS${code}`);
      const position = file.getLineAndCharacterOfPosition(start ?? 0);
      findings.push({
        code: `TS${code}`,
        column: position.character + 1,
        line: position.line + 1,
        path: file.fileName.slice(root.length),
        tool: "typescript",
      });
    }
  }
  if (config.order.includes("architecture")) {
    for (const file of program.getSourceFiles()) {
      if (roots.has(file.fileName))
        findings.push(...architecture(file, config));
    }
  }
  return findings;
}

function architecture(file: ts.SourceFile, config: Config): Diagnostic[] {
  const findings: Diagnostic[] = [];
  function visit(node: ts.Node) {
    const specifier = moduleSpecifier(node);
    if (specifier && ts.isStringLiteralLike(specifier)) {
      const id = specifier.text;
      const target = id.startsWith(".")
        ? path.posix.join(
            path.posix.dirname(file.fileName.slice(root.length)),
            id,
          )
        : id;
      if (
        config.forbiddenImports.some(
          (prefix) => target === prefix || target.startsWith(`${prefix}/`),
        )
      ) {
        const position = file.getLineAndCharacterOfPosition(
          specifier.getStart(file),
        );
        findings.push({
          code: "forbidden-import",
          column: position.character + 1,
          line: position.line + 1,
          path: file.fileName.slice(root.length),
          tool: "architecture",
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return findings;
}

function moduleSpecifier(node: ts.Node) {
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
    return node.argument.literal;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
    return node.moduleSpecifier;
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  )
    return node.arguments[0];
}
