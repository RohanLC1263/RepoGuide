# Security notes: known dependency advisories

**Checked 2026-12-29** (T-028) with `npm audit` on a clean `npm ci`. Advisories are published daily, so a later run can show more. This page does not claim the project has no vulnerabilities; it lists what `npm audit` reported and what was done.

## Summary

Counts are affected packages, as `npm audit` counts them.

| | Critical | High | Moderate | Low | Total |
|---|---|---|---|---|---|
| Before, production | 2 | 9 | 7 | 0 | 18 |
| Before, development only | 1 | 7 | 22 | 1 | 31 |
| **After, production** | **0** | **1** | **1** | **0** | **2** |
| **After, development only** | **0** | **2** | **20** | **1** | **23** |

"Production" means `npm audit --omit=dev`: the package is in the dependency tree of something in `dependencies`. It does not mean RepoGuide runs the affected code.

Only `package-lock.json` changed. Packages were updated inside the version ranges already declared, with no major bump. `npm audit fix` was not used as is, because it would also have moved the MCP SDK.

## What remains in production

| Package | Severity | Why it is still here | Does RepoGuide use the affected code? |
|---|---|---|---|
| `@modelcontextprotocol/sdk` 1.29.0 (direct) | high: 6 advisories | **A non-major fix exists: 1.32.0 or later.** Held back by the task's rule not to upgrade the SDK | They concern HTTP transports, OAuth and bearer tokens, HTTP redirects, and experimental tasks. RepoGuide's server imports only `Server` and `StdioServerTransport` (`src/mcp/mcpServer.ts:27-28`), opens no HTTP port and declares no tasks. Judged not reachable by reading the imports; not tested by an exploit |
| `@hono/node-server` 1.19.20 (through the SDK) | moderate: `serveStatic` path decoding | The fix is 2.1.3, a major version | It is the SDK's HTTP server adapter, and RepoGuide does not import it. Same judgement |

## What remains in development only

None of these is needed to run the command line or the MCP server.

| Packages | Severity | Why not fixed |
|---|---|---|
| `tar` 7.5.24 (through `@electron/rebuild`, `node-gyp`) | high | Fixed in 8.x; `node-gyp` asks for `^7.5.4` |
| `serialize-javascript`, `diff` (through `mocha`) | high, low | `mocha` 11 asks for `^6.0.2` and `^7.0.0`; the fixes are in later majors |
| `mocha`, `@vscode/test-cli`, `c8`, `test-exclude`, `glob`, `minimatch` | moderate | The fixed `glob` and `minimatch` are later majors than these packages accept |
| `jest` 30.4.2 and 7 packages under it (`@jest/*`, `jest-*`) | moderate | Same `glob` and `minimatch`. npm offers `jest` 30.5.2, outside the exact version pinned in `package.json` |
| `typescript-eslint` 8.58.1 and 5 packages under it | moderate | An update inside the range exists, but it pulls `minimatch` from 10 to 11. It was tried and left out under the no-major rule |

## What was updated

Production: `cross-spawn` 7.1.2 and `proxy-addr` 2.0.8 (both critical), `adm-zip`, `axios`, `body-parser`, `fast-uri`, `follow-redirects`, `sharp`, `zod`, `hono`, `ip-address`, `protobufjs`, `qs`, `semver`. This also cleared `@huggingface/transformers` and `onnxruntime-node`, which were listed only because of them.

Development: `handlebars` 4.7.10 (critical), `electron` 42.11.18, `undici`, `browserslist`, `js-yaml`, `brace-expansion`, `@humanfs/node`, `baseline-browser-mapping`.

## Before publishing

- A visitor who runs `npm ci` still sees 25 vulnerabilities, 3 of them high and none critical.
- The cheapest next step is the MCP SDK to 1.32 or later. It needs the MCP envelope and protocol tests re-run.
- `tree-sitter` stays at 0.21.1 (ledger #121) and `vectordb` (LanceDB) at its current version. `npm audit` reports nothing for either.
