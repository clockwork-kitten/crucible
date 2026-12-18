#!/usr/bin/env node
import { readFileSync } from "node:fs";

import { canonical } from "./contracts.js";
import { checkCode, fixCode } from "./index.js";

const [command, ...extra] = process.argv.slice(2);
if ((command !== "check" && command !== "fix") || extra.length > 0) {
  console.error("Usage: crucible check|fix < snapshot.json");
  process.exitCode = 2;
} else {
  if (process.versions.bun !== undefined) {
    console.error(
      `unsupported-environment: Bun cannot run Crucible. Use Node.js 24 or 26: node ./node_modules/.bin/crucible ${command} < snapshot.json`,
    );
  }
  try {
    const operation = command === "check" ? checkCode : fixCode;
    const result = await operation(JSON.parse(readFileSync(0, "utf8")));
    process.stdout.write(`${canonical(result)}\n`);
    const exits = { fail: 1, pass: 0, "pass-review-required": 3 };
    process.exitCode = exits[result.classification];
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) {
      console.error("Invalid Crucible snapshot");
      process.exitCode = 2;
    } else {
      console.error("Crucible engine failure");
      process.exitCode = 1;
    }
  }
}
