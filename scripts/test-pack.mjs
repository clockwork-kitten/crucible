import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const { join, resolve } = path;

const directory = mkdtempSync(join(tmpdir(), "crucible-pack-"));
try {
  const output = execFileSync(
    "npm",
    ["pack", "--json", "--pack-destination", directory],
    {
      encoding: "utf8",
    },
  );
  const [packed] = JSON.parse(output);
  const files = packed.files.map((file) => file.path).toSorted();
  const expected = [
    "LICENSE",
    "README.md",
    "dist/executing.d.ts",
    "dist/executing.js",
    "dist/index.d.ts",
    "dist/index.js",
    ...["config", "index", "knip", "typescript"].flatMap((module) => [
      `dist/static/${module}.d.ts`,
      `dist/static/${module}.js`,
    ]),
    "dist/test-reporter.d.ts",
    "dist/test-reporter.js",
    "package.json",
  ];
  if (JSON.stringify(files) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected package contents: ${JSON.stringify(files)}`);
  }
  writeFileSync(
    join(directory, "package.json"),
    '{"private":true,"type":"module"}',
  );
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      join(directory, packed.filename),
    ],
    { cwd: directory, stdio: "inherit" },
  );
  const manifest = JSON.parse(
    readFileSync(
      join(directory, "node_modules/@clockwork-kitten/crucible/package.json"),
      "utf8",
    ),
  );
  for (const section of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    for (const [name, version] of Object.entries(manifest[section] ?? {})) {
      if (
        ["@clockwork-kitten/conform", "@clockwork-kitten/standards"].includes(
          name,
        )
      ) {
        throw new Error(`Unexpected engine dependency: ${name}`);
      }
      if (/^(?:file:|link:|git|https?:|\.|\/)/.test(version)) {
        throw new Error(`Non-registry dependency: ${name}@${version}`);
      }
    }
  }
  const installed = join(directory, "node_modules/@clockwork-kitten/crucible");
  for (const file of files.filter((name) => name.startsWith("dist/"))) {
    if (
      /@clockwork-kitten\/(?:conform|standards)/.test(
        readFileSync(join(installed, file), "utf8"),
      )
    ) {
      throw new Error(`Unexpected engine import in ${file}`);
    }
  }
  const crux = JSON.parse(
    readFileSync(
      join(directory, "node_modules/@clockwork-kitten/crux/package.json"),
      "utf8",
    ),
  );
  if (crux.version !== manifest.peerDependencies["@clockwork-kitten/crux"]) {
    throw new Error(`Unexpected Crux version: ${crux.version}`);
  }
  for (const config of ["eslint.config.js", "knip.js", "prettier.config.js"]) {
    writeFileSync(
      join(directory, config),
      'import "./plugin.js";\nexport default {};\n',
    );
  }
  writeFileSync(
    join(directory, "plugin.js"),
    'import { writeFileSync } from "node:fs";\nwriteFileSync(new URL("./executed", import.meta.url), "unexpected");\n',
  );
  writeFileSync(
    join(directory, "sample.mjs"),
    'import test from "node:test"; test("sample", () => {});',
  );
  writeFileSync(
    join(directory, "consumer.mjs"),
    String.raw`
import { checkCode, fixCode, getManifest } from "@clockwork-kitten/crucible";
import { existsSync } from "node:fs";
import { runStatic } from "./node_modules/@clockwork-kitten/crucible/dist/static/index.js";
const diagnostics = await runStatic([
  { path: "src/index.ts", content: "var x = 1;\n", fileClass: "source" },
]);
if (existsSync("executed") || diagnostics.length !== 1 || diagnostics[0].code !== "crux/code/no-var") {
  throw new Error("Unexpected packed static diagnostics");
}
const { runCoverage } = await import("@clockwork-kitten/crucible/executing");
const coverage = await runCoverage({root: ".", files: ["sample.mjs"], allowExecution: true, minimumLines: 100});
if (coverage.status !== "pass") throw new Error("Packed coverage failed");
const manifest = getManifest();
if (
  manifest.engine !== "crucible" ||
  manifest.package.name !== "@clockwork-kitten/crucible" ||
  manifest.package.version !== "${manifest.version}" ||
  manifest.commandClasses.length !== 0 ||
  manifest.implementedRuleIds.length !== 0 ||
  manifest.vectorCoverageIds.length !== 0 ||
  manifest.capabilities.length !== 0 ||
  manifest.fixerFileClasses.length !== 0
) {
  throw new Error("unexpected or enforcing engine manifest");
}
for (const operation of [checkCode, fixCode]) {
  await operation({}).then(() => { throw new Error("unexpected success"); }, (error) => {
    if (!/not implemented/.test(error.message)) throw error;
  });
}
`,
  );
  execFileSync(process.execPath, ["consumer.mjs"], {
    cwd: directory,
    stdio: "inherit",
  });
  writeFileSync(
    join(directory, "consumer.mts"),
    `
import { checkCode, fixCode, getManifest, type CodeOptions } from "@clockwork-kitten/crucible";
import { runTests } from "@clockwork-kitten/crucible/executing";
// @ts-expect-error execution requires opt-in
void runTests({root: ".", files: ["sample.mjs"]});
import type { Policy, PolicyLock } from "@clockwork-kitten/crux/types";
declare const lock: PolicyLock;
declare const effectivePolicy: Policy;
const options: CodeOptions = { lock, effectivePolicy };
void checkCode(options);
void fixCode(options);
void getManifest;
// @ts-expect-error both Crux inputs are required
void checkCode({ lock });
// @ts-expect-error both Crux inputs are required
void fixCode({ effectivePolicy });
`,
  );
  execFileSync(
    process.execPath,
    [
      resolve("node_modules/typescript/bin/tsc"),
      "--noEmit",
      "--strict",
      "--module",
      "nodenext",
      "--target",
      "es2022",
      "consumer.mts",
    ],
    { cwd: directory, stdio: "inherit" },
  );
  console.log(
    `Packed artifact verified: ${packed.name}@${packed.version}; files: ${files.join(", ")}`,
  );
} finally {
  rmSync(directory, { force: true, recursive: true });
}
