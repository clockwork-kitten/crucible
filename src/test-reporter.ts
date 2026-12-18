import type { TestEvent } from "node:test/reporters";

import { createHash } from "node:crypto";
import path from "node:path";

/** Keep test names and arbitrary repository output out of adapter evidence. */
export default async function* report(events: AsyncIterable<TestEvent>) {
  const outcomes = createHash("sha256");
  let lines: [number, number] | undefined;
  for await (const { data, type } of events) {
    if (type === "test:pass" || type === "test:fail") {
      const file = data.file && path.relative(process.cwd(), data.file);
      outcomes.update(
        JSON.stringify([file, data.name, type, !!data.skip, !!data.todo]),
      );
    }
    if (type === "test:coverage") {
      const { coveredLineCount, totalLineCount } = data.summary.totals;
      lines = [coveredLineCount, totalLineCount];
    }
    if (type === "test:summary" && !data.file) {
      yield JSON.stringify({
        lines,
        outcomes: outcomes.digest("hex"),
        tests: data.counts.tests,
      });
    }
  }
}
