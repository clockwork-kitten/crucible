# Crucible

Crucible is the independent source, test, architecture, and tooling conformance engine for Clockwork Kitten. The public API is a **non-enforcing skeleton**. Internal static adapters produce diagnostics, not compliance verdicts. `getManifest` reports the package identity and schema compatibility while declaring zero rules, vectors, capabilities, and fixer write scopes. `checkCode` and `fixCode` reject explicitly rather than returning a passing result. Do not use it to assess compliance.

## API and boundaries

The ESM API accepts a `CodeOptions` object containing an explicit Crux `PolicyLock` and effective `Policy`. Callers supply both from the one Crux instance resolved for their repository; Crucible does not discover policy or import Conform. The skeleton does not yet validate the inputs, the lock, their integrity, or their relationship. Those checks and the engine implementation are future work.

Crux is a peer dependency, currently pinned to the published `@clockwork-kitten/crux@0.1.0-alpha.3`. No compatibility with other Crux versions or integrated bundles is claimed. This package provides no legacy aliases or migrations.

## Static adapter boundary

`src/static/index.ts` accepts classified, repository-relative POSIX paths and text, not a working directory. Callers supply resolved data, not plugins, scripts, or configuration paths. Static checks never load adopter configuration, run tests, install dependencies, or modify the repository. Knip runs in a disposable source projection. Files classified as documentation, Markdown, `llms.txt`, generated and vendor trees are excluded. No new public subpath or legacy command is provided.

See the [static parity ledger](docs/static-parity.md) for the fixture revision, normalized results, unsupported overlays, and limits of the published comparison evidence.

## Development

Install Bun 1.3.14 and Node.js 24 or 26, then run `bun install --frozen-lockfile` and `bun run ci`. CI runs type checking, dead-code and lint checks, formatting, dependency audit, unit tests with coverage, build, and a packed-artifact consumer check. `bun run build` emits Node ESM and declarations to `dist/`; `bun run test:pack` requires a build and installs the tarball plus its Crux peer from npm in a temporary directory.

The supported target environments for the eventual engine are Node.js 24 and 26 on Linux and macOS. This skeleton does not yet perform runtime/environment validation and has no verdict-producing operation.

## Publishing

Publishing is configured for a version-matching `v*` tag after the full OS/Node CI matrix passes. Configure npm trusted publishing for this repository's `.github/workflows/publish.yml` and protect the GitHub `npm-publish` environment before publishing. The workflow uses OIDC and provenance, not a long-lived npm token. Protect `main` and require pull requests before merging. The workflow does not itself configure npm, GitHub environment protection, or branch protection.
