# Crucible

Crucible is the independent source, test, architecture, and tooling conformance engine for Clockwork Kitten. The root API is a **non-enforcing skeleton**. `getManifest` reports the package identity and schema compatibility while declaring zero rules, vectors, capabilities, and fixer write scopes. `checkCode` and `fixCode` reject explicitly rather than returning a passing result. The internal static adapters and separate executing adapters produce diagnostics and observations, not compliance verdicts.

## API and boundaries

The ESM API accepts a `CodeOptions` object containing an explicit Crux `PolicyLock` and effective `Policy`. Callers supply both from the one Crux instance resolved for their repository; Crucible does not discover policy or import Conform. The skeleton does not yet validate the inputs, the lock, their integrity, or their relationship. Those checks and the engine implementation are future work.

Crux is a peer dependency, currently pinned to the published `@clockwork-kitten/crux@0.1.0-alpha.3`. No compatibility with other Crux versions or integrated bundles is claimed. This package provides no legacy aliases or migrations.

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

Install Bun 1.3.14 and Node.js 24 or 26, then run `bun install --frozen-lockfile` and `bun run ci`. CI runs type checking, dead-code and lint checks, formatting, dependency audit, unit tests with coverage, build, and a packed-artifact consumer check. `bun run build` emits Node ESM and declarations to `dist/`; `bun run test:pack` requires a build and installs the tarball plus its Crux peer from npm in a temporary directory.

Executing adapters require Node.js 24 or 26 on Linux or macOS. Bun is for development, not adapter execution.

## Publishing

Publishing is configured for a version-matching `v*` tag after the full OS/Node CI matrix passes. Configure npm trusted publishing for this repository's `.github/workflows/publish.yml` and protect the GitHub `npm-publish` environment before publishing. The workflow uses OIDC and provenance, not a long-lived npm token. Protect `main` and require pull requests before merging. The workflow does not itself configure npm, GitHub environment protection, or branch protection.
