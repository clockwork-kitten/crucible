# Static adapter parity — fixture revision 2

Run `bun install --frozen-lockfile` and `bun run test` on Node 24 or 26. `src/static/index.test.ts` contains the input snapshots and exact expected diagnostics. `bun run ci` additionally exercises the compiled private modules in a clean npm consumer. There is no bundle or public engine verdict yet.

## Evidence and limits

The published `@clockwork-kitten/crux@0.1.0-alpha.3` exports `vectors/crucible` (source revision `3f7035d1c9b11cef83e30d450e463ee84106d525`) and `reconciliation/existing-behavior` (Conform inventory `9ae50e9c1e9f77c018cb476fb0a7aa5e76071d0b`). The suite compares each of 25 vector outcomes against its named rule, including the source/documentation boundary. These are proposed rules, not an enforcement or promotion decision.

The published reconciliation records establish ownership and defaults, **not** the complete pre-split configs or execution transcript. No published P02 denominator/goldens or runnable old package was available for a same-corpus comparison. The following differences are for review, not an assertion of exact old-runner parity. Before cutover, compare the published P02 corpus when available; do not load Standards source to reconstruct it.

**P02 replay: 0 of 10 goldens compared, not a pass.** [The characterization review](https://github.com/clockwork-kitten/standards/pull/29) identifies reviewed revision `dffaa45438077c4284f7f2ba288dbc75047bec65` (legacy input `50f290ddce8984ace6f9c7a5e161242f9ee4b0e5`). The published Crux package does not export `characterization/denominator.json` or the ten JSON goldens. No corresponding Standards release assets, unexpired Actions artifacts or tracking-issue artifacts were listed on 2026-12-17. The missing comparisons are ESLint base/Astro, Prettier base/Astro, TypeScript, Knip, configuration resolution, ordering, exits and static/executing classification. The mixed snapshot below is Crucible-only evidence, not a reconstruction using locally installed tools.

Revision 2 also checks literal `import("…")` and `typeof import("…")` type dependencies. Before filtering or analysis, every snapshot path component is compared using canonical decomposition and locale-independent uppercase. Different spellings of a shared directory, duplicate leaves and file/directory collisions are rejected in either input order, even when Knip is disabled.

| Inventory surface                                                                                         | Static behavior and intentional differences                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artifact.config.eslint.base`, `adapter.code.eslint`, `adapter.code.bedrock`                              | ESLint 9.39.5 Linter, `@typescript-eslint/parser` 8.76.0, built-in rules and syntax selectors for the 12 published concepts. No plugin or Bedrock runtime, inline ESLint directives, or legacy ID translation. Syntactic checks do not infer receiver types or follow indirect exports.                                                                                           |
| `artifact.config.prettier.base`, `adapter.code.prettier`                                                  | Prettier 3.10.3 defaults with explicit built-in parsers for scripts, JSON/JSONC, CSS/SCSS, HTML and YAML. No docs, ignores from disk, config lookup or writes. Unknown formats report `unsupported-format`.                                                                                                                                                                       |
| `artifact.config.eslint.astro`, `artifact.config.prettier.astro`                                          | Astro overlays require plugins. Instead of running them or claiming a pass, `.astro` reports `unsupported-astro` and `unsupported-format`. Component internals are not analyzed.                                                                                                                                                                                                  |
| `artifact.config.tsconfig.base`, `config.key.code.tsconfig`, `adapter.code.typecheck`                     | TypeScript 5.9.3 strict ES2022, ESNext/Bundler, JSX preserved, no emit. Snapshot and compiler libraries only. No project discovery, extends, references, disk dependencies or language-service plugins. Missing external declarations can produce unresolved imports.                                                                                                             |
| `artifact.config.knip.base`, `adapter.code.knip`                                                          | Knip 5.88.1 checks files, exports and types from root/src index and test entries. Only script snapshots outside the tool-config class go into a fresh directory with generated JSON, no adopter manifest, dependencies, scripts, or inherited process environment. Node plugin disabled. No dependency/script usage verdict. Nonzero exit or timeout (30 seconds) fails analysis. |
| `config.key.code`, `default.config.default.*`, `config.loader.typescript-default-export`, `command.check` | Explicit invocation selects the code track; all tools default on, with data-only opt-outs. No docs-only discovery, executable loader, CLI exit mapping, or fixes. The order below is a deterministic replacement, not a verified legacy subprocess order.                                                                                                                         |
| Architecture and comments (no matching static ID in this Crux release)                                    | Explicit forbidden package/path prefixes match literal imports, re-exports, dynamic imports and require calls. Relative edges normalize against the importer. No alias or computed-target resolution. Exact case-sensitive substrings in parsed comments including JSDoc produce one diagnostic per matching comment. No Markdown link validation or invented policy IDs.         |

## P02 comparison inputs

Verify the published artifact digest before reading its JSON. Check the legacy revision and exact ten-file set against the denominator. Preserve array order, record each golden's P01 citations, and report missing evidence separately from matches and intentional differences. Do not run legacy code or load executable configuration.

For the Crucible side, run `bun run build` followed by:

```sh
node --input-type=module -e 'import {generateConfig} from "./dist/static/config.js"; console.log(JSON.stringify(generateConfig(), null, 2))'
```

| P02 surface                     | Crucible observation to compare                                                                 |
| ------------------------------- | ----------------------------------------------------------------------------------------------- |
| ESLint base                     | `eslint` rules and parser identity; published rule vectors                                      |
| ESLint Astro                    | `unsupported-astro` in the unsupported-overlay fixture                                          |
| Prettier base                   | `prettier` defaults and explicit parser selection                                               |
| Prettier Astro                  | `unsupported-format` in the unsupported-overlay fixture                                         |
| TypeScript                      | `typescript` options and snapshot-only resolution                                               |
| Knip                            | `knip` entry/project patterns, projected manifest and report categories                         |
| Configuration resolution        | Explicit options, default enablement, opt-outs and packed config canaries                       |
| Ordering                        | `order` and normalized mixed snapshot; distinguish reporting order from invocation order        |
| Exits                           | Diagnostics versus rejected analysis; no CLI exit contract at this boundary                     |
| Static/executing classification | Static canaries checked before importing the separate opt-in executing adapter in the pack test |

## Normalized mixed snapshot

Order is tool, ordinal path, one-based line and column, then code. Reversing files must yield the same records. No tool prose, source snippets, or absolute paths are part of these records.

```text
eslint        src/index.ts       3:20  crux/code/no-explicit-any
prettier      src/index.ts       1:1   format
typescript    src/index.ts       4:7   TS2322
knip          src/private/db.ts  1:14  exports
knip          src/unused.ts      1:1   files
architecture  src/index.ts       1:8   forbidden-import
comments      src/index.ts       2:1   forbidden-term
```
