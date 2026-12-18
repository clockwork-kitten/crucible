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
    "dist/contracts.d.ts",
    "dist/contracts.js",
    "dist/executing.d.ts",
    "dist/executing.js",
    "dist/index.d.ts",
    "dist/index.js",
    "dist/result.d.ts",
    "dist/result.js",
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
      "--package-lock=true",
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
import effectivePolicy from "@clockwork-kitten/crux/policy/existing-behavior" with {type:"json"};
import { deepStrictEqual } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
const peerPath = "@clockwork-kitten/crux/policy/existing-behavior";
if (createRequire(import.meta.url).resolve(peerPath) !== createRequire(import.meta.resolve("@clockwork-kitten/crucible")).resolve(peerPath)) {
  throw new Error("Consumer and Crucible resolved different Crux copies");
}
import { runStatic } from "./node_modules/@clockwork-kitten/crucible/dist/static/index.js";
const diagnostics = await runStatic([
  { path: "src/index.ts", content: "var x = 1;\n", fileClass: "source" },
]);
if (existsSync("executed") || diagnostics.length !== 1 || diagnostics[0].code !== "crux/code/no-var") {
  throw new Error("Unexpected packed static diagnostics");
}
const manifest = getManifest();
if (
  manifest.engine !== "crucible" ||
  manifest.package.name !== "@clockwork-kitten/crucible" ||
  manifest.package.version !== "${manifest.version}" ||
  !manifest.commandClasses.includes("static") ||
  manifest.implementedRuleIds.length !== 12 ||
  manifest.vectorCoverageIds.length !== 25 ||
  !manifest.capabilities.includes("typescript-analysis") ||
  manifest.fixerFileClasses.length !== 0
) {
  throw new Error("unexpected engine manifest");
}
const environment = {
  nodeMajor: Number(process.versions.node.split(".")[0]),
  operatingSystem: process.platform,
  packageManagerLock: "package-lock.json",
  verdictRuntime: "node"
};
const context = {
  engineIntegrity: "${packed.integrity}", runId: "packed", environment,
  files: [{ path: "src/index.ts", content: "var x = 1;", fileClass: "source" }],
  scope: {kind: "repository", paths: []}, repository: {revision: "a".repeat(40)}
};
for (const operation of [checkCode, fixCode]) {
  const result = await operation({...context, lock: null, effectivePolicy});
  if(result.classification!=="fail" || result.completionState!=="unlocked" || existsSync("executed")) throw new Error("Packed unlocked check failed");
}
const registryUrl = "https://registry.npmjs.org/";
const policyPackage = {
  name: "@clockwork-kitten/crux", version: "${crux.version}", registryUrl,
  integrity: JSON.parse(readFileSync("package-lock.json", "utf8")).packages["node_modules/@clockwork-kitten/crux"].integrity
};
function component(componentId, role) {
  return {
    componentId, role, verdictProducing: true, manifestHash: manifest.manifestHash,
    capabilities: componentId === "crucible" ? manifest.capabilities : [],
    package: {name: "@clockwork-kitten/" + componentId, version: manifest.package.version, integrity: context.engineIntegrity, registryUrl}
  };
}
const effectivePolicyHash = "e6de75811d2ab5ddf97715de722ac6445fb73197e6a7de3e43e1a56766d1b220";
const lock = {
  schemaVersion: "1.0.0", bundleId: "crucible-fixture-v1", policyPackage, environment,
  components: {
    crux: {componentId: "crux", role: "policy", package: policyPackage, capabilities: [], verdictProducing: false, manifestHash: null},
    canon: component("canon", "engine"), conform: component("conform", "orchestrator"),
    crucible: component("crucible", "engine"), tools: []
  },
  capabilities: manifest.capabilities, schemaMajors: {lock: 1, policy: 1, result: 1},
  effectivePolicyHash, effectivePolicyInputs: [{inputId: "policy.json", kind: "base-policy", contentHash: effectivePolicyHash}],
  repository: {profile: "static", declaredShape: "typescript-package"}
};
const standalone = await checkCode({...context, lock, effectivePolicy});
const payload = JSON.stringify({...context, lock, effectivePolicy, runId: "integrated"});
const integrated = await checkCode(JSON.parse(payload));
deepStrictEqual(integrated, {...standalone, runId: "integrated"});
deepStrictEqual(standalone.findings.map(f => [f.ruleId, f.disposition]), manifest.implementedRuleIds.map(id => [id, "not-enforced"]));
if (standalone.classification !== "pass" || existsSync("executed")) throw new Error("Packed locked check failed");
const repositoryGlossary = [{term: "widget", definition: "Repository widget"}];
const normalized = structuredClone(effectivePolicy);
normalized.studioGlossary.push(...repositoryGlossary);
const glossaryLock = structuredClone(lock);
glossaryLock.effectivePolicyInputs.unshift({
  kind: "repository-config", inputId: "glossary.json",
  contentHash: "4ec9e08d031cb53660a89682676edc49512c37798f4939ff07054f654b93630b"
});
glossaryLock.effectivePolicyHash = "48e560666f324e5e25fa733c737c390ca010a5d818599d54255ad01e6f30ecda";
for (const operation of [checkCode, fixCode]) {
  const result = await operation({...context, lock: glossaryLock, effectivePolicy: normalized, repositoryGlossary});
  deepStrictEqual(result.findings, standalone.findings);
  if (result.classification !== "pass" || result.effectivePolicyHash !== glossaryLock.effectivePolicyHash) throw new Error("Packed glossary check failed");
}
const promoted = structuredClone(effectivePolicy);
for (const rule of promoted.rules) {
  if (rule.owner === "crucible") Object.assign(rule, {lifecycle: "error", defaultSeverity: "error"});
}
const rehashed = structuredClone(lock);
rehashed.effectivePolicyHash = "daf206e0633ba3a4cf9921f75793ca291c3ba0b1b6c295f85710f7838ec7bf14";
const rejected = await fixCode({...context, lock: rehashed, effectivePolicy: promoted});
if (rejected.completionState !== "integrity-failure" || rejected.counts.failing !== 12) throw new Error("Packed engine accepted synthetic promotions");
rehashed.effectivePolicyInputs[0].contentHash = rehashed.effectivePolicyHash;
const redirected = await checkCode({...context, lock: rehashed, effectivePolicy: promoted});
if (redirected.completionState !== "compatibility-failure") throw new Error("Packed engine accepted a redirected base");
const { runCoverage } = await import("@clockwork-kitten/crucible/executing");
const coverage = await runCoverage({root: ".", files: ["sample.mjs"], allowExecution: true, minimumLines: 100});
if (coverage.status !== "pass") throw new Error("Packed coverage failed");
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
declare const context: Omit<CodeOptions,"lock"|"effectivePolicy">;
const options: CodeOptions = { ...context, lock, effectivePolicy };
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
