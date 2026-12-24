# Crucible

Crucible is the independent source, test, architecture, and tooling conformance engine for Clockwork Kitten. `getManifest()` declares 12 static source rules, 25 vectors and the `typescript-analysis` capability. **Implementation is not promotion:** the published Crux policy marks all 12 rules `proposed`. Crucible reports them as `not-enforced` without evaluating them.

## API and boundaries

`checkCode(options)` and `fixCode(options)` return a validated Crux `EngineResult`. Both use the same `CodeOptions` in standalone and integrated calls. Supply parsed `lock`, `effectivePolicy`, classified `files` (`path`, `fileClass`, `content`), `runId`, `repository` (revision and baseRevision for changes), observed `environment`, `scope` and the installed Crucible tarball's `engineIntegrity` (npm SHA-512 SRI). Use NFC repository-relative POSIX paths and list literal paths in change/path scopes. The caller supplies a complete snapshot for that scope. There is no disk discovery, Conform import or second policy resolver.

Crucible validates Crux schemas, package identity, registry, peer SRI, engine SRI and manifest, schema versions, capability union, observed runtime, profile and policy inputs. The installer/orchestrator remains responsible for graph uniqueness, provenance and full bundle reconciliation. Malformed invocations reject. Mismatches, unsupported environments, incomplete analysis and unknown or unimplemented applicable rules are non-passing. For standalone diagnostics explicitly pass `lock: null` with the published `existing-behavior` policy; the static CI profile returns `unlocked` / `fail`, never a verified pass.

Only `typescript-package` is supported by the pinned policy. Other declared shapes return `unsupported` before selector matching. `effectivePolicy` is the caller's normalized Crux policy, not the base-policy input. The `base-policy` record always hashes the published `existing-behavior` artifact. Rehashing a changed rule, lifecycle or vector cannot authorize a different base. Supply overrides and exceptions separately through `repositoryPolicy` and `exceptions`. Unknown or removed rule references in those inputs or a baseline produce active, unsuppressible integrity errors. Locations use logical artifact names, not caller paths.

For repository glossary additions, supply `repositoryGlossary` as the normalized Crux `Policy["studioGlossary"]` array of additions, e.g. `[{ "term": "widget", "definition": "Repository widget" }]`. The lock's `repository-config` record hashes that array. The entries must already appear exactly once in `effectivePolicy.studioGlossary`; terms cannot shadow studio entries. Removing those entries must recover the pinned base. Crucible never merges inputs. Alpha.3 defines no general repository-config payload schema; this API accepts only the glossary array for that input, not arbitrary config objects or rule/selector edits.

Hashes are lowercase SHA-256 of RFC 8785 JSON. The manifest omits `manifestHash` from its own hash and reserves a null package integrity slot. This version accepts a `base-policy` input and optional `repository-config`, `repository-policy` and `exception-ledger` records, one per supplied artifact, sorted by `inputId`, each with its own content hash. The effective hash covers the normalized policy directly, or `{ effectivePolicy, repositoryPolicy, exceptions }` omitting absent optional keys when either is supplied. Glossary additions are already in the policy and are not counted twice. `baseline` is separate and must match the bundle, policy hash and fingerprint version `1.0.0`; migrations are unsupported.

For applicable rules, repository overrides set severity or mark a disabled rule for review. Scoped exceptions take precedence over count baselines. Baseline records use the first occurrence fingerprint and cover only their declared count. Fingerprints include a digest of syntax tokens, not source text, coordinates or parser prose. `fixCode` reports remaining findings with command `fix`: even under `full`, no published rule authorizes writes, so the manifest declares **no writable classes**. Unsupported fixer claims fail closed. Neither root operation runs adopter tests or executable configuration.

Crux is a peer dependency, currently pinned to the published `@clockwork-kitten/crux@0.1.0-alpha.3`. No compatibility with other Crux versions or integrated bundles is claimed. This package provides no legacy aliases or migrations.

### Command line

Run `crucible check < snapshot.json` or `crucible fix < snapshot.json` under Node.js 24 or 26 on Linux or macOS. Standard input is one JSON `CodeOptions` object, including the complete classified snapshot and explicit policy described above. Neither command discovers files, loads plugins or writes fixes. Standard output is one canonical JSON engine result. Exit codes are 0 (pass), 1 (fail), 2 (invalid invocation, diagnostic on stderr) and 3 (pass requiring review). Unsupported environment records fail with `completionState: "unsupported"`.

Bun can install Crucible but cannot run a supported verdict. If Bun runs the CLI, stderr shows how to retry under Node.js 24 or 26: `node ./node_modules/.bin/crucible check < snapshot.json` (or substitute `fix`).

### Engine evidence

Run `bun run vitest run src/index.test.ts` after installation. `crucible-fixture-v1` is a synthetic caller fixture, not a released bundle. It uses Crucible `0.1.0-alpha.1`, repository revision `5e1b523b34c58d744c93db3654e9eff6eeccd5ce` and Crux vector revision `3f7035d1c9b11cef83e30d450e463ee84106d525`. Published policy yields 12 informational dispositions and zero failures. A test-only copy sets the 12 rules to error to exercise every vector and reject each inverted expectation. Direct and serialized integrated inputs in opposite file orders yield identical partials except run ID: `src/a.ts` strict-equality and `src/index.ts` no-var, both active, two errors, `fail`. These tests do not load another engine or alter the reviewed static ledger.

## Static adapter boundary

`src/static/index.ts` accepts classified, repository-relative POSIX paths and text, not a working directory. Callers supply resolved data, not plugins, scripts, or configuration paths. Static checks never load adopter configuration, run tests, install dependencies, or modify the repository. Knip runs in a disposable source projection. Files classified as documentation, Markdown, `llms.txt`, generated and vendor trees are excluded. No new public subpath or legacy command is provided.

See the [static parity ledger](docs/static-parity.md) for the fixture revision, normalized results, unsupported overlays, and limits of the published comparison evidence.

## Executing adapters

**Trusted repositories only.** Tests, plugins and executable configuration can run arbitrary code with your permissions, twice. This is not a sandbox. Do not invoke these adapters in static checks or untrusted PR jobs. The caller must authorize execution; importing the root API does not load the adapters.

```js
import { runCoverage, runTests } from "@clockwork-kitten/crucible/executing";

const options = {
  allowExecution: true,
  root: process.cwd(),
  files: ["test/example.mjs"],
};
const tests = await runTests(options);
const coverage = await runCoverage({ ...options, minimumLines: 80 });
```

Each call runs Node's built-in test runner twice, serially, with unique sorted literal repository-relative NFC paths, no symlinks or discovery, and only `LANG=C` and `TZ=UTC` supplied in the environment. `timeoutMs` (default 60000) bounds each configuration and runner subprocess separately; expiration kills its process group. An optional `config` names an explicit `.mjs` module that must silently default-export only `{ testTimeoutMs: 5000 }` (positive integer milliseconds). This sets Node's per-test limit, not the outer deadline. SHA-256 evidence covers the declared module's bytes (not transitive imports) and the normalized effective `{ args, timeoutMs }` JSON. Arguments omit the machine-specific reporter location.

`minimumLines` must be an integer percentage from 0 through 100. Fractional values are rejected because Node truncates them. Coverage includes loaded files including tests, not unimported source. Configuration results travel on a separate pipe; any stdout or stderr from configuration rejects the run. On timeout the adapter closes its pipes without waiting for detached descendants, which can outlive the process group.

Results include both attempts, Node version, exit codes on completion, a digest of test outcomes, and `[covered, total]` lines for coverage. Matching observations return `pass`, `fail` or `timeout`; differences return `non-reproducible`, never a passing retry. Matching attempts cannot prove determinism. Invalid inputs, configuration and missing reports reject. No mutation gate, legacy script aliases or implicit policy defaults are provided.

### Parity evidence

The [P02 characterization inventory](https://github.com/clockwork-kitten/standards/blob/9c4e1cced2ecb88f176d3e1ecb18210fd100a20d/packages/conform/characterization/denominator.json) ([published summary](https://github.com/clockwork-kitten/standards/pull/29)) covers ESLint, Prettier, TypeScript, Knip, configuration, ordering, exits and execution classifications. It lists no standalone test or coverage adapter predecessor. Crux `0.1.0-alpha.3` publishes no executing vectors; its reconciliation drops Bedrock's `test` and `test:coverage` scripts.

These are new adapters, so `src/executing.test.ts` fixture v1 compares against direct Node: 2/5 lines passes at 40%, rejects a 40.5% request before execution and fails at 41%. It also checks file execution order, trust, hashes, configuration noise, a failing then passing test, a stalled process and inherited pipes. No integrated bundle or legacy runner is involved.

## Development

Install Bun 1.3.14 and Node.js 24 or 26, then run `bun install --frozen-lockfile` and `bun run ci`. CI runs type checking, dead-code and lint checks, formatting, dependency audit, unit tests with coverage, build, and a packed-artifact consumer check. `bun run build` emits Node ESM and declarations to `dist/`; `bun run test:pack` requires a build and installs the tarball and exact public Crux peer in separate npm and Bun projects. Each exercises the installed ESM, declarations, executable, locked and unlocked results, and unsupported environments.

Executing adapters require Node.js 24 or 26 on Linux or macOS. Bun is for development, not adapter execution.

### CI supersession

From a trusted checkout with read-only GitHub CLI access, run
`node scripts/ci-supersession.mjs refs/heads/main` or replace the full ref
with an open PR number. The JSON report compares the live head with the
highest numbered direct CI run for that push ref or PR. `stale` lists only
older queued, pending or running first attempts on different commits. It
excludes retries, dispatches and all `publish.yml` stages (verification,
approval, publishing and public proof), even on the same commit.

This snapshot is **not authorization to cancel**. A delayed event or retry
could evict newer pending work even with cancellation disabled in a shared
concurrency group. There is no such group, and checks may still use runners.
An uncertain newest association, retry or head mismatch withholds candidates;
API errors and incomplete inventories stop the report. Leave runs alone and
escalate ambiguous results with run links to a maintainer. If scope or gates
drift, revert the diagnostic change; do not rerun a release or change settings.

## Publishing

Before release, configure the npm trusted publisher for `clockwork-kitten/crucible`, workflow `publish.yml`, environment `npm-publish`. Require human review and restrict deployments to `main` in that GitHub environment. Protect `main` with required pull requests. These are external prerequisites, not settings applied by the workflow.

Manually dispatch **Publish** on `main` with the exact reviewed `package.json` version (`X.Y.Z-alpha.N`). Tags do not trigger publication. After the Linux/macOS × Node 24/26 matrix passes, approve the environment deployment for the reviewed commit. Only this job can request an OIDC token. It publishes the tested Linux Node 24 tarball publicly under `next` with provenance, without an npm secret.

Each stage keeps Linux versions parallel. `verify-macos` and `public-proof-macos` each acquire a separate runner and run Node 24 then 26 in independent checkouts with separate npm and Bun caches. A failed first leg does not suppress the second when setup is safe. Both named outcomes must succeed. Failed verification blocks publication; `release-success` requires both public proof jobs after publication.

At the next authorized release, compare runner assignment, execution, serial wall time and timeout margin for each stage with the prior matrix. Check the Actions contexts on the dispatch SHA, including both version summaries. If a result is missing, timing threatens coverage or gates drift, stop, retain the run and attempt links, and escalate to the release owner. Revert the affected workflow change through review; never rerun verification to recover a published release, republish, or relax approval.

The public proof repeats the matrix against the exact npm version, checks its SHA-512 integrity against the published archive, requires SLSA provenance and verifies registry signatures and attestations with `npm audit signatures`. After confirmed publication, use `EXPECTED_REGISTRY=https://registry.npmjs.org/ EXPECTED_CANDIDATE='@clockwork-kitten/crucible@<exact-version>' EXPECTED_INTEGRITY='sha512-…' bun run test:public` from the release commit with the published candidate and digest.

Only a valid registry document for that package missing the exact version can trigger another metadata read (npm pack's `ETARGET` or npm view's version `E404`). HTTP 404 is fatal. Metadata and the single archive download share 180 seconds including requests, at least six seconds between starts and at most 31 attempts. The proof checks the downloaded SHA-512 before offline archive inspection. Installs, signature checks and suites run once. On exhaustion, ambiguous errors or mismatched proof, stop and give the release owner the target, attempt, elapsed time and error. Investigate before rerunning only failed proof jobs. If recovery masks failures or changes gates, revert the retry change; never republish or bypass verification.
