import type {
  EngineResult,
  Policy,
  PolicyLock,
} from "@clockwork-kitten/crux/types";

import published from "@clockwork-kitten/crux/policy/existing-behavior" with { type: "json" };
import nodePath from "node:path";

import type { CodeOptions } from "./index.js";
import type { Diagnostic } from "./static/config.js";

import { basePolicyHash, hash } from "./contracts.js";
import { implementedRuleIds } from "./static/config.js";
import { runStatic, snapshot } from "./static/index.js";

type Finding = EngineResult["findings"][number];
type Rule = Policy["rules"][number];
const fingerprintVersion = "1.0.0";
const integrityRemediation =
  "Resolve the rule against the locked engine manifest.";
const severityRank = { error: 0, info: 2, warning: 1 };
const { matchesGlob } = nodePath;

export async function evaluate(
  options: CodeOptions,
  lock: PolicyLock,
  result: EngineResult,
): Promise<void> {
  const { effectivePolicy: policy, scope } = options;
  if (lock.repository.declaredShape !== "typescript-package") {
    result.completionState = "unsupported";
    return;
  }
  const profile = policy.profiles.find((p) => p.profileId === result.profile);
  checkReferences(options, result);
  const baseMismatch = !matchesBase(policy, options.repositoryGlossary);
  if (result.findings.length === 0 && baseMismatch)
    reportBaseMismatch(policy, result);
  if (
    baseMismatch ||
    result.findings.length > 0 ||
    !profile ||
    !profile.allowedCheckKinds.includes("static") ||
    new Set(policy.profiles.map((p) => p.profileId)).size !==
      policy.profiles.length ||
    !validMetadata(options, lock)
  ) {
    result.completionState = "integrity-failure";
    finish(result);
    return;
  }
  const files = snapshot(options.files);
  if (
    scope.kind !== "repository" &&
    scope.paths.some(
      (path) => !options.files.some((file) => file.path === path),
    )
  ) {
    result.completionState = "incomplete";
    return;
  }
  const sources = files.filter(
    (file) =>
      file.fileClass === "source" &&
      (scope.kind === "repository" || scope.paths.includes(file.path)) &&
      policy.fileClassRules.some(
        (r) => r.fileClass === "source" && matches(file.path, r),
      ),
  );
  const active = new Map<
    string,
    { paths: Set<string>; rule: Rule; severity: Finding["effectiveSeverity"] }
  >();
  for (const rule of policy.rules) {
    const original = published.rules.find((r) => r.ruleId === rule.ruleId);
    if (original && original.owner !== rule.owner) {
      result.completionState = "integrity-failure";
      continue;
    }
    if (rule.owner !== "crucible") continue;
    const override = options.repositoryPolicy?.severityOverrides.find(
      (o) => o.ruleId === rule.ruleId,
    );
    if (rule.suppressionFormIds.length > 0 || rule.fix.kind !== "none") {
      result.findings.push(finding(rule, "unimplemented", "error"));
      result.completionState = "integrity-failure";
      continue;
    }
    if (rule.lifecycle === "proposed" || rule.lifecycle === "removed") {
      result.findings.push(finding(rule, rule.lifecycle, "info"));
      continue;
    }
    if (
      !rule.selectors.repositoryShapes.includes(lock.repository.declaredShape)
    )
      continue;
    if (
      !original ||
      !implementedRuleIds.includes(rule.ruleId) ||
      rule.aspect !== original.aspect ||
      rule.fileClass !== "source" ||
      rule.checkKind !== "static" ||
      rule.implementation.adapterRequirements.length > 0 ||
      rule.implementation.capabilities.some(
        (c) => !lock.components.crucible.capabilities.includes(c),
      )
    ) {
      result.findings.push(
        finding(rule, original ? "unimplemented" : "unknown", "error"),
      );
      result.completionState = "integrity-failure";
      continue;
    }
    if (override?.severity === "disabled") {
      result.findings.push(
        finding(rule, "disabled-by-override", rule.defaultSeverity),
      );
      continue;
    }
    const paths = new Set(
      sources
        .filter((file) => matches(file.path, rule.selectors))
        .map((file) => file.path),
    );
    active.set(rule.ruleId, {
      paths,
      rule,
      severity: override?.severity ?? rule.defaultSeverity,
    });
  }
  const selected = sources.filter((file) =>
    [...active.values()].some((a) => a.paths.has(file.path)),
  );
  if (selected.some((file) => !/\.(?:[cm]?[jt]s|[jt]sx)$/.test(file.path)))
    result.completionState = "unsupported";
  if (selected.length > 0 && result.completionState === "complete") {
    let diagnostics: Diagnostic[];
    try {
      diagnostics = await runStatic(selected, {
        anchors: true,
        disabled: [
          "comments",
          "knip",
          "architecture",
          "prettier",
          "typescript",
        ],
      });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      // Do not leak parser messages, file contents or host paths into canonical JSON.
      result.completionState = "engine-failure";
      diagnostics = [];
    }
    const occurrences = new Map<string, number>();
    for (const diagnostic of diagnostics) {
      if (diagnostic.code === "syntax") {
        result.completionState = "incomplete";
        continue;
      }
      const check = active.get(diagnostic.code);
      if (!check?.paths.has(diagnostic.path)) continue;
      const first = finding(check.rule, "active", check.severity, diagnostic);
      const id = first.fingerprint.value;
      const ordinal = (occurrences.get(id) ?? 0) + 1;
      occurrences.set(id, ordinal);
      const item =
        ordinal === 1
          ? first
          : finding(check.rule, "active", check.severity, diagnostic, ordinal);
      disposition(item, id, options);
      result.findings.push(item);
    }
  }
  const { perFindingBytes, totalBytes } = profile.evidenceLimits;
  let bytes = 0;
  for (const { evidence } of result.findings) {
    bytes += evidence.byteLength;
    if (evidence.byteLength > perFindingBytes || bytes > totalBytes) {
      result.findings = [];
      result.completionState = "incomplete";
      return;
    }
  }
  finish(result);
}

function checkReferences(options: CodeOptions, result: EngineResult): void {
  const { baseline, effectivePolicy, exceptions, repositoryPolicy } = options;
  const rules = new Map(
    effectivePolicy.rules.map((rule) => [rule.ruleId, rule]),
  );
  const occurrences = new Map<string, number>();
  function check(id: string, path: string, owner?: string) {
    const rule = rules.get(id);
    let reason: string;
    if (!rule || !published.rules.some((item) => item.ruleId === id))
      reason = "unknown-rule";
    else if (rule.lifecycle === "removed") reason = "removed-rule";
    else if (owner && owner !== rule.owner) reason = "wrong-owner";
    else if (!owner && rule.lifecycle === "proposed")
      reason = "proposed-baseline";
    else return;
    const key = `${path}:${id}:${reason}`;
    const ordinal = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, ordinal);
    result.findings.push(
      integrityFinding(
        id,
        rule?.lifecycle ?? "proposed",
        path,
        reason,
        reason === "unknown-rule" ? "unknown" : "integrity-failure",
        ordinal,
      ),
    );
  }
  for (const entry of exceptions?.entries ?? [])
    check(entry.ruleId, "exceptions.json", entry.ruleOwner);
  for (const entry of repositoryPolicy?.severityOverrides ?? [])
    check(entry.ruleId, "repository-policy.json", entry.owner);
  for (const { record } of baseline?.entries ?? [])
    check(record.ruleId, "baseline.json");
}

function compare(a: string, b: string): number {
  return a < b ? -1 : Number(a > b);
}

function disposition(item: Finding, first: string, options: CodeOptions): void {
  const { fingerprint, location, ruleId } = item;
  const exception = options.exceptions?.entries.find(
    (entry) =>
      entry.ruleId === ruleId &&
      entry.ruleOwner === "crucible" &&
      (entry.scope.kind === "repository" ||
        (entry.scope.kind === "paths"
          ? entry.scope.paths.includes(location.path)
          : entry.scope.fingerprints.includes(fingerprint.value))),
  );
  if (exception) {
    item.state = item.disposition = "excepted";
    item.matchedRecord = { kind: "exception", recordId: exception.exceptionId };
  } else if (
    options.baseline?.entries.some(
      ({ record }) =>
        record.ruleId === ruleId &&
        record.path === location.path &&
        record.fingerprint === first &&
        record.count >= fingerprint.occurrenceOrdinal,
    )
  ) {
    item.state = item.disposition = "baselined";
    item.matchedRecord = { kind: "baseline", recordId: first };
  }
}

function finding(
  rule: Pick<Rule, "aspect" | "lifecycle" | "remediation" | "ruleId">,
  state: Finding["state"],
  severity: Finding["effectiveSeverity"],
  diagnostic?: Diagnostic,
  ordinal = 1,
  input = "policy.json",
): Finding {
  const path = diagnostic?.path ?? input;
  const structuralAnchor = diagnostic?.anchor ?? rule.aspect;
  const ruleId = rule.ruleId;
  const integrity =
    state === "unknown" ||
    state === "unimplemented" ||
    state === "integrity-failure";
  const identity = integrity ? structuralAnchor : (diagnostic?.code ?? state);
  const summary = `${ruleId}: ${integrity ? identity : state}`;
  let status: Finding["disposition"] = "active";
  if (state === "proposed" || state === "removed") status = "not-enforced";
  if (state === "disabled-by-override") status = state;
  return {
    disposition: status,
    effectiveSeverity: integrity ? "error" : severity,
    evidence: {
      byteLength: Buffer.byteLength(summary),
      identity,
      redactions: [],
      summary,
      truncated: false,
    },
    fingerprint: {
      occurrenceOrdinal: ordinal,
      value: hash({
        identity,
        occurrenceOrdinal: ordinal,
        path,
        ruleId,
        structuralAnchor,
        version: 1,
      }),
      version: 1,
    },
    fixStatus: "not-fixable",
    kind: integrity ? "integrity" : "policy",
    lifecycle: rule.lifecycle,
    location: {
      path,
      structuralAnchor,
      ...(diagnostic && { column: diagnostic.column, line: diagnostic.line }),
    },
    owner: "crucible",
    remediation: integrity ? integrityRemediation : rule.remediation,
    ruleId,
    state,
  };
}

function finish(result: EngineResult): void {
  const { counts, findings } = result;
  findings.sort(
    (a, b) =>
      Number(b.kind === "integrity") - Number(a.kind === "integrity") ||
      severityRank[a.effectiveSeverity] - severityRank[b.effectiveSeverity] ||
      compare(a.location.path, b.location.path) ||
      (a.location.line ?? 0) - (b.location.line ?? 0) ||
      (a.location.column ?? 0) - (b.location.column ?? 0) ||
      compare(a.ruleId, b.ruleId) ||
      compare(a.fingerprint.value, b.fingerprint.value) ||
      a.fingerprint.occurrenceOrdinal - b.fingerprint.occurrenceOrdinal,
  );
  for (const finding of findings) {
    counts.total++;
    counts[finding.effectiveSeverity]++;
    if (
      finding.kind === "integrity" ||
      (finding.disposition === "active" &&
        finding.effectiveSeverity === "error")
    )
      counts.failing++;
    if (finding.disposition === "disabled-by-override") counts.reviewRequired++;
  }
  if (result.completionState === "complete" && counts.failing === 0)
    result.classification = counts.reviewRequired
      ? "pass-review-required"
      : "pass";
}

function integrityFinding(
  ruleId: string,
  lifecycle: Rule["lifecycle"],
  path: string,
  reason: string,
  state: "integrity-failure" | "unimplemented" | "unknown",
  ordinal = 1,
): Finding {
  return finding(
    {
      aspect: reason,
      lifecycle,
      remediation: integrityRemediation,
      ruleId,
    },
    state,
    "error",
    undefined,
    ordinal,
    path,
  );
}

function matches(
  path: string,
  selectors: Policy["fileClassRules"][number] | Rule["selectors"],
): boolean {
  return (
    selectors.include.some((pattern) => matchesGlob(path, pattern)) &&
    !selectors.exclude.some((pattern) => matchesGlob(path, pattern))
  );
}

// Verify the caller's normalized result by removing only exact, unique additions.
// No configuration discovery, merging or policy resolution happens here.
function matchesBase(
  policy: Policy,
  additions?: Policy["studioGlossary"],
): boolean {
  if (!additions) return hash(policy) === basePolicyHash;
  const terms = new Map(
    additions.map(({ definition, term }) => [term, definition]),
  );
  const glossary = policy.studioGlossary;
  if (
    terms.size !== additions.length ||
    new Set(glossary.map((entry) => entry.term)).size !== glossary.length
  )
    return false;
  const studioGlossary = glossary.filter(
    ({ definition, term }) => terms.get(term) !== definition,
  );
  return (
    glossary.length - studioGlossary.length === terms.size &&
    hash({ ...policy, studioGlossary }) === basePolicyHash
  );
}

function reportBaseMismatch(policy: Policy, result: EngineResult): void {
  const owned = policy.rules.filter((rule) => rule.owner === "crucible");
  const unknown = owned.find(
    (rule) => !implementedRuleIds.includes(rule.ruleId),
  );
  if (unknown) {
    result.findings.push(
      integrityFinding(
        unknown.ruleId,
        unknown.lifecycle,
        "policy.json",
        "unknown-rule",
        "unknown",
      ),
    );
    return;
  }
  for (const original of published.rules) {
    if (original.owner !== "crucible") continue;
    const rule = owned.find((item) => item.ruleId === original.ruleId);
    if (!rule || hash(rule) !== hash(original)) {
      result.findings.push(
        integrityFinding(
          original.ruleId,
          rule?.lifecycle ?? "proposed",
          "policy.json",
          "base-policy-mismatch",
          "unimplemented",
        ),
      );
    }
  }
}

function validMetadata(options: CodeOptions, lock: PolicyLock): boolean {
  const { baseline, effectivePolicy, exceptions, repositoryPolicy } = options;
  const overrides = repositoryPolicy?.severityOverrides ?? [];
  const entries = exceptions?.entries ?? [];
  return (
    new Set(effectivePolicy.rules.map((rule) => rule.ruleId)).size ===
      effectivePolicy.rules.length &&
    (!repositoryPolicy ||
      (repositoryPolicy.profileId === lock.repository.profile &&
        repositoryPolicy.repositoryShape === lock.repository.declaredShape)) &&
    new Set(overrides.map((o) => o.ruleId)).size === overrides.length &&
    new Set(entries.map((entry) => entry.exceptionId)).size ===
      entries.length &&
    (!baseline ||
      (baseline.bundleId === lock.bundleId &&
        baseline.effectivePolicyHash === lock.effectivePolicyHash &&
        baseline.fingerprintVersion === fingerprintVersion &&
        baseline.migrations.length === 0 &&
        new Set(baseline.entries.map((entry) => entry.record.fingerprint))
          .size === baseline.entries.length &&
        baseline.entries.every(
          ({ record }) => record.fingerprintVersion === fingerprintVersion,
        )))
  );
}
