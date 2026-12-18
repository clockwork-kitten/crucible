import type {
  Baseline,
  EngineManifest,
  EngineResult,
  ExceptionLedger,
  Policy,
  PolicyLock,
  RepositoryPolicy,
} from "@clockwork-kitten/crux/types";

import baseline from "@clockwork-kitten/crux/schemas/baseline" with { type: "json" };
import bundle from "@clockwork-kitten/crux/schemas/bundle" with { type: "json" };
import manifest from "@clockwork-kitten/crux/schemas/engine-manifest" with { type: "json" };
import result from "@clockwork-kitten/crux/schemas/engine-result" with { type: "json" };
import exception from "@clockwork-kitten/crux/schemas/exception" with { type: "json" };
import fingerprint from "@clockwork-kitten/crux/schemas/fingerprint" with { type: "json" };
import lock from "@clockwork-kitten/crux/schemas/lock" with { type: "json" };
import policy from "@clockwork-kitten/crux/schemas/policy" with { type: "json" };
import profile from "@clockwork-kitten/crux/schemas/profile" with { type: "json" };
import repository from "@clockwork-kitten/crux/schemas/repository-policy" with { type: "json" };
import rule from "@clockwork-kitten/crux/schemas/rule" with { type: "json" };
import suppression from "@clockwork-kitten/crux/schemas/suppression" with { type: "json" };
import { fullFormats } from "ajv-formats/dist/formats.js";
import { Ajv2020 } from "ajv/dist/2020.js";
import { createHash } from "node:crypto";

// Canonical existing-behavior JSON from the pinned Crux alpha.3 tarball.
export const basePolicyHash: string =
  "e6de75811d2ab5ddf97715de722ac6445fb73197e6a7de3e43e1a56766d1b220";

const ajv = new Ajv2020({
  formats: fullFormats,
  schemas: [bundle, fingerprint, profile, rule, suppression],
  strict: false,
});
export const valid = {
  baseline: ajv.compile<Baseline>(baseline),
  exceptions: ajv.compile<ExceptionLedger>(exception),
  glossary: ajv.compile<Policy["studioGlossary"]>(
    policy.properties.studioGlossary,
  ),
  lock: ajv.compile<PolicyLock>(lock),
  manifest: ajv.compile<EngineManifest>(manifest),
  policy: ajv.compile<Policy>(policy),
  repository: ajv.compile<RepositoryPolicy>(repository),
  result: ajv.compile<EngineResult>(result),
};

// JCS uses ECMAScript primitive serialization and UTF-16 key ordering.
export function canonical(value: unknown): string {
  if (Array.isArray(value))
    return `[${Array.from(value, canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    if (Object.prototype.toString.call(value) !== "[object Object]")
      throw new TypeError("Expected JSON object");
    return `{${Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : Number(a > b)))
      .map(([key, item]) => `${canonical(key)}:${canonical(item)}`)
      .join(",")}}`;
  }
  if (
    value === null ||
    typeof value === "boolean" ||
    Number.isFinite(value) ||
    (typeof value === "string" && !/[\uD800-\uDFFF]/u.test(value))
  )
    return JSON.stringify(value);
  throw new TypeError("Expected canonical JSON data");
}

export function hash(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex");
}
