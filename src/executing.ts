import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import nodePath from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 2_147_483_647;
const MAX_REPORT_LENGTH = 1024;
const reporter = new URL(
  import.meta.url.endsWith(".ts") ? "./test-reporter.ts" : "./test-reporter.js",
  import.meta.url,
);

/** Explicit trusted invocation. No file, script or configuration discovery. */
export type ExecutionOptions = {
  allowExecution: true;
  config?: string;
  files: readonly string[];
  root: string;
  timeoutMs?: number;
};

/** Ordered observations, not an engine verdict or a guarantee of reproducibility. */
export type ExecutionResult = {
  attempts: readonly [Attempt, Attempt];
  checkKind: "executing";
  node: string;
  status: "non-reproducible" | Attempt["status"];
  tool: "coverage" | "tests";
};

type Attempt =
  | (Invocation & Report & { code: null | number; status: "fail" | "pass" })
  | (Invocation & { status: "timeout" })
  | { sourceHash: string; status: "timeout" };

type Invocation = {
  args: string[];
  effectiveHash: string;
  sourceHash?: string;
};

type Report = {
  lines?: [number, number];
  outcomes: string;
  tests: number;
};

async function checkedPath(root: string, file: string): Promise<string> {
  if (
    !file ||
    file !== file.normalize("NFC") ||
    /[\\*?[\]{}()!|\0]/u.test(file) ||
    file.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    throw new Error("Expected a literal repository-relative file");
  }
  const path = nodePath.join(root, file);
  const info = await stat(path);
  if (
    nodePath.relative(root, await realpath(path)) !== file ||
    !info.isFile()
  ) {
    throw new Error("Expected a regular repository file without symlinks");
  }
  return file;
}

function hash(input: Buffer | string): string {
  return createHash("sha256").update(input).digest("hex");
}

function invoke(
  cwd: string,
  arguments_: string[],
  timeoutMs: number,
  kind: "config" | "runner",
) {
  return new Promise<{
    code: null | number;
    output: string;
    timedOut: boolean;
  }>((resolve, reject) => {
    const child = spawn(process.execPath, arguments_, {
      cwd,
      detached: true,
      env: { LANG: "C", TZ: "UTC" },
      stdio:
        kind === "config"
          ? ["ignore", "pipe", "pipe", "pipe"]
          : ["ignore", "pipe", "ignore"],
    });
    child.once("error", reject);
    let output = "";
    let noisy = false;
    const [, stdout, stderr, configResult] = child.stdio;
    const report = kind === "config" ? configResult : stdout;
    if (!(report instanceof Readable)) {
      child.kill("SIGKILL");
      reject(new Error("Missing subprocess result pipe"));
      return;
    }
    if (kind === "config") {
      const markNoisy = () => {
        noisy = true;
      };
      stdout?.on("data", markNoisy);
      stderr?.on("data", markNoisy);
    }
    const timer = setTimeout(() => {
      // Detached descendants can keep a pipe open after the process group exits.
      stdout?.destroy();
      stderr?.destroy();
      configResult?.destroy();
      // Node's test runner creates its own children; stop the whole group.
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "ESRCH"
        ))
          reject(error);
      }
      resolve({ code: child.exitCode, output: "", timedOut: true });
    }, timeoutMs);
    report.setEncoding("utf8").on("data", (chunk: string) => {
      if (output.length <= MAX_REPORT_LENGTH) output += chunk;
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (kind === "config" && noisy) {
        reject(
          new Error("Unexpected output from executable test configuration"),
        );
        return;
      }
      resolve({ code, output, timedOut: false });
    });
  });
}

function timeout(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_TIMEOUT_MS
  ) {
    throw new RangeError("Invalid execution timeout");
  }
  return value;
}

const loadConfig = `
import { writeSync } from "node:fs";
const { default: config } = await import(process.argv[1]);
if (Object.keys(config).join() !== "testTimeoutMs" || !Number.isInteger(config.testTimeoutMs)) process.exit(1);
writeSync(3, String(config.testTimeoutMs));
`;

/** Run Node line coverage twice with a caller-supplied percentage threshold. */
export async function runCoverage(
  options: ExecutionOptions & { minimumLines: number },
): Promise<ExecutionResult> {
  const { minimumLines } = options;
  if (!Number.isInteger(minimumLines) || minimumLines < 0 || minimumLines > 100)
    throw new RangeError("Invalid line coverage threshold");
  return execute(options, minimumLines);
}

/** Run explicit Node tests twice; repository code executes with caller privileges. */
export function runTests(options: ExecutionOptions): Promise<ExecutionResult> {
  return execute(options);
}

async function attempt(
  root: string,
  files: string[],
  timeoutMs: number,
  config?: string,
  minimumLines?: number,
): Promise<Attempt> {
  let testTimeoutMs = timeoutMs;
  let sourceHash: string | undefined;
  if (config) {
    const path = nodePath.join(root, config);
    sourceHash = hash(await readFile(path));
    const result = await invoke(
      root,
      ["--input-type=module", "--eval", loadConfig, pathToFileURL(path).href],
      timeoutMs,
      "config",
    );
    if (result.timedOut) return { sourceHash, status: "timeout" } as const;
    if (result.code !== 0 || !/^\d{1,10}$/u.test(result.output))
      throw new Error("Invalid executable test configuration");
    testTimeoutMs = timeout(Number(result.output));
  }
  const arguments_ = [
    "--test",
    "--test-concurrency=1",
    `--test-timeout=${testTimeoutMs}`,
  ];
  if (minimumLines !== undefined)
    arguments_.push(
      "--experimental-test-coverage",
      `--test-coverage-lines=${minimumLines}`,
    );
  arguments_.push("--", ...files);
  const effectiveHash = hash(JSON.stringify({ args: arguments_, timeoutMs }));
  const evidence = { args: arguments_, effectiveHash, sourceHash };
  const { code, output, timedOut } = await invoke(
    root,
    [`--test-reporter=${reporter.href}`, ...arguments_],
    timeoutMs,
    "runner",
  );
  if (timedOut) return { ...evidence, status: "timeout" } as const;
  if (!output || output.length > MAX_REPORT_LENGTH)
    throw new Error("Missing or oversized Node test report");
  const { lines, outcomes, tests }: Report = JSON.parse(output);
  if (
    !Number.isSafeInteger(tests) ||
    tests < 1 ||
    !/^[a-f0-9]{64}$/u.test(outcomes) ||
    (minimumLines !== undefined && (!lines || lines[1] <= 0))
  )
    throw new Error("Incomplete Node test report");
  return {
    ...evidence,
    code,
    lines,
    outcomes,
    status: code === 0 ? "pass" : "fail",
    tests,
  } as const;
}

async function execute(options: ExecutionOptions, minimumLines?: number) {
  if (options.allowExecution !== true)
    throw new Error("Repository execution requires explicit permission");
  if (
    process.versions.bun ||
    !["24", "26"].includes(process.versions.node.split(".")[0]) ||
    !["darwin", "linux"].includes(process.platform)
  ) {
    throw new Error("Unsupported execution environment");
  }
  const timeoutMs = timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const root = await realpath(options.root);
  const files = [...new Set(options.files)].toSorted();
  if (files.length === 0) throw new Error("Explicit test files required");
  for (const file of files) await checkedPath(root, file);
  const config =
    options.config === undefined
      ? undefined
      : await checkedPath(root, options.config);
  if (config && !config.endsWith(".mjs"))
    throw new Error("Expected a declared .mjs test configuration");
  const first = await attempt(root, files, timeoutMs, config, minimumLines);
  const second = await attempt(root, files, timeoutMs, config, minimumLines);
  return {
    attempts: [first, second],
    checkKind: "executing",
    node: process.version,
    status:
      JSON.stringify(first) === JSON.stringify(second)
        ? first.status
        : "non-reproducible",
    tool: minimumLines === undefined ? "tests" : "coverage",
  } as const;
}
