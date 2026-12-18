import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Config, Diagnostic, StaticFile } from "./config.js";

const timeout = 30_000;
const categories = ["exports", "types"] as const;
type Location = { col: number; line: number };
type Report = {
  files: string[];
  issues: (Record<(typeof categories)[number], Location[]> & {
    file: string;
  })[];
};

export function checkKnip(files: StaticFile[], config: Config): Diagnostic[] {
  if (files.length === 0) return [];
  // Never give Knip an adopter manifest, dependencies, scripts, or config tree.
  const cwd = mkdtempSync(path.join(tmpdir(), "crucible-static-"));
  try {
    for (const file of files) {
      const target = path.join(cwd, file.path);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, file.content, { flag: "wx" });
    }
    writeFileSync(path.join(cwd, "package.json"), '{"private":true}');
    writeFileSync(path.join(cwd, "knip.json"), JSON.stringify(config.knip));
    writeFileSync(
      path.join(cwd, "tsconfig.json"),
      JSON.stringify({ compilerOptions: config.typescript }),
    );
    const cli = fileURLToPath(
      new URL("../bin/knip.js", import.meta.resolve("knip")),
    );
    const result = spawnSync(
      process.execPath,
      [
        cli,
        "--config",
        "knip.json",
        "--no-gitignore",
        "--no-progress",
        "--include",
        "files,exports,types",
        "--reporter",
        "json",
        "--no-exit-code",
      ],
      { cwd, encoding: "utf8", env: {}, timeout },
    );
    if (result.status !== 0) throw new Error("Static Knip analysis failed");
    const report: Report = JSON.parse(result.stdout);
    const diagnostics: Diagnostic[] = report.files.map((path) => ({
      code: "files",
      column: 1,
      line: 1,
      path,
      tool: "knip",
    }));
    for (const row of report.issues) {
      for (const code of categories) {
        for (const location of row[code]) {
          diagnostics.push({
            code,
            column: location.col,
            line: location.line,
            path: row.file,
            tool: "knip",
          });
        }
      }
    }
    return diagnostics;
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}
