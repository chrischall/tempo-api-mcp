# tempo-api-mcp

MCP server exposing the Tempo REST API (v4) to Claude via stdio transport. Forty-odd tools for worklogs, plans, teams, accounts, projects, timesheet approvals, periods, schedules, and Tempo configuration.

## Commands

```bash
npm run build          # tsc + mcp-utils-bundle → dist/index.js + dist/bundle.js
npm test               # tsc typecheck (src + tests via tsconfig.test.json) + vitest run
npm run skills:check   # SKILL.md fleet sections match the built server (run after build)
npm run test:watch     # vitest watch
npm run test:coverage  # tsc typecheck + v8 coverage (text + html)
```

Run locally (requires built dist):
```bash
TEMPO_API_TOKEN=xxx npm run dev   # node dist/index.js
```

## Tool naming

All tools are prefixed `tempo_` (e.g. `tempo_get_worklogs`, `tempo_create_worklog`, `tempo_get_timesheet_approval_status`).

## Architecture

```
src/
  index.ts          # entry — `runMcp({ name, version, deps: client, tools: [...] })` from @chrischall/mcp-utils
  client.ts         # TempoClient — thin wrapper over `createApiClient` (mcp-utils); Bearer auth, retry, timeout
  tools/
    worklogs.ts     # worklogs CRUD + search + by-user/project/issue/team/account
    plans.ts        # plans CRUD (resource allocations)
    teams.ts        # teams CRUD + team-memberships list/search
    accounts.ts     # accounts CRUD + search + categories
    hints.ts        # `_meta.mint` context-group hints via `mintMeta('work')` (mcp-utils/mint; one canonical read — approvals waiting, whats-due, `view: brief`, `start`/`end` on the period's end); pinned by tests/hints.test.ts
    projects.ts     # projects, timesheet approvals (read + submit/approve/reject/reopen/recall), logs, periods, user-schedule, global config, work attributes, roles
```

Each tool file exports `register(server: McpServer, client: TempoClient)` and calls `server.registerTool(name, def, handler)` for each tool. To add a new domain, create `src/tools/<name>.ts` with a `register` export and add it to the `tools` array in `src/index.ts`.

Most plumbing lives in **`@chrischall/mcp-utils`**, not this repo: `runMcp` (boots the high-level `McpServer` + stdio transport, prints the AI-maintained banner to stderr), `createApiClient`/`fetchJson` (Bearer auth, retry, timeout, auth/rate-limit error mapping), `loadDotenvSafely`, `readEnvVar` (placeholder-defended env parsing), `buildOptionalBody` (body builders), and `textResult`/`rawTextResult` (tool output). `TempoClient` (`client.ts`) just configures `createApiClient` for Tempo; the tool modules still receive the SDK's high-level `McpServer`.

Read tools answer through `src/view.ts` (mcp-utils `createViewKit`; the canonical read uses the brief-capable kit, whose `briefResult` wraps the lines in the untrusted envelope): `viewResponse` for config-shaped data, `untrustedViewResponse` for any read whose payload carries text other org members write (worklog descriptions, timesheet-approval comments). The latter wraps the result in mcp-utils' `untrustedEnvelope`; pair it with `${UNTRUSTED_DESCRIPTION_SUFFIX}` on the tool description (fleet-audit#905).

## Environment

```
TEMPO_API_TOKEN=   # required — Bearer token from Tempo → Settings → API integration
```

Loaded from `.env` at the repo root via `loadDotenvSafely` (mcp-utils; silent if dotenv is unavailable, e.g. inside the mcpb bundle). `TempoClient`'s constructor **defers** the missing-token error rather than throwing — so the server still boots and answers the host's install-time smoke test with no token configured; the error is re-raised at the first tool call. It reads the token with mcp-utils' `deferredEnv` (read once at construction; `get()` throws the held error on use). Like `readEnvVar`, it treats blank/unsubstituted (`${FOO}` literal) values as missing, defending against MCP hosts that pass `.mcp.json` env blocks through unexpanded.

## Testing

Tests live in `tests/` — `client.test.ts`, one file per tool module under `tests/tools/`, and `version-sync.test.ts`. Run with `npm test`. No real API calls — `client.test.ts` stubs global `fetch` (`vi.stubGlobal`); the tool tests mock `TempoClient.request`. `tests/version-sync.test.ts` uses the shared `versionSyncTest` helper from `@chrischall/mcp-utils/test` to assert every `// x-release-please-version` marker in `src/` matches `package.json` (guards against release-please skipping a marker). The contract tests come from the `@chrischall/mcp-utils/test` kit: `server-boot.test.ts` (`defineServerBootSuite`), `tool-annotations.test.ts` (`annotationProblems` + this repo's inverse-test table), `hints.test.ts` (`expectMintHintContract` + the intent table, and `expectCanonicalReadContract` with the canonical read's ranged/standing decision), `packaging.test.ts` (`checkPackaging` / `checkManifestRoster` / `checkReleaseFiles`); `tests/_served.ts` lists the registered tools in-process. `brief.test.ts` pins the approval queue's brief lines. `vitest.config.ts` is `defineFleetConfig` with v8 coverage reports but **no** thresholds.

## Plugin / Marketplace

```
.claude-plugin/
  plugin.json       # Claude Code plugin manifest (MCP server config via npx)
  marketplace.json  # Marketplace catalog entry
manifest.json       # Anthropic MCPB manifest (used by `npx @anthropic-ai/mcpb pack`)
server.json         # modelcontextprotocol/registry submission
skills/tempo-api-mcp/
  SKILL.md          # Claude Code skill — teaches Claude when/how to use the tools
.mcp.json           # Project-scoped config: launches the published package (`npx -y tempo-api-mcp`)
```

## Versioning

Publishing limits (the `server.json` 100-char description cap), the version-carrying files and the never-hand-bump rule live in `chrischall/workflows` `docs/fleet-conventions.md`; `tests/packaging.test.ts` (`checkPackaging` / `checkReleaseFiles`) enforces them here.

### Release workflow

Commits land on `main` via PR. release-please (`.github/workflows/release-please.yml`) opens or updates a `chore(main): release X.Y.Z` PR whenever Conventional-Commit messages (`feat:`, `fix:`, etc.) accumulate. Merging the release PR creates the tag and a GitHub Release. The `publish` job in the same workflow then:

- Rebuilds, packages a `skills/tempo-api-mcp/SKILL.md`-only `.skill` zip, and `npx @anthropic-ai/mcpb pack` → `.mcpb` bundle (there is no `.mcpbignore`: the shared `mcp-publish` action packs its allowlist — `manifest.json`, `package.json`, `dist/bundle.js`, `LICENSE`)
- `npm publish --access public --provenance`
- Publishes to the MCP Registry via `mcp-publisher` (GitHub OIDC)
- Conditionally publishes the skill to ClawHub (skipped if `CLAWHUB_TOKEN` is not set)
- Attaches `.skill` and `.mcpb` to the GitHub Release

<!-- pr-workflow:v3 -->
## Pull requests & release notes

Fleet policy — Conventional-Commit PR titles, labels, the auto-review /
auto-merge ladder, auto-review follow-up issues, PR timing, and release PRs —
lives in `~/.claude/CLAUDE.md`. Don't restate it here; the copies drifted.

Shared technical conventions (publishing, bundling, versioning guards,
write-verification, transport archetypes, testing traps) live in
[`chrischall/workflows`](https://github.com/chrischall/workflows):
`docs/fleet-conventions.md`, plus `README.md` for the CI pipeline contract.

## Gotchas

- **ESM + NodeNext**: imports must use `.js` extensions even for `.ts` source files (e.g. `import { TempoClient } from './client.js'`).
- **Rate limiting / auth / timeout**: configured once via `createApiClient` in `client.ts` — `retry: { count: 1, delayMs: 2000 }` (429 retried once after 2 s, then `Rate limited by Tempo API`), `onUnauthorized` → `TEMPO_API_TOKEN is invalid or expired` (distinct from the missing-token message), `timeout: 30_000`. Change behaviour there, not per handler.
- **API base**: all requests go to `https://api.tempo.io` with paths like `/4/worklogs`. The `/4/` prefix is part of each handler's `path`, not the base.
- **Env-var sanitisation**: use `readEnvVar` from `@chrischall/mcp-utils` (treats blank, literal `undefined`/`null`, and unsubstituted `${FOO}` as missing) for any new env vars — don't hand-roll parsing.
- **stdio transport**: `runMcp` prints the AI-maintained banner to **stderr** only — stdout is reserved for JSON-RPC; `loadDotenvSafely` is likewise quiet. Never `console.log` from a handler.
- **Build before run**: `dist/` must exist before running the server manually. `npm run build` runs `tsc` (→ `dist/index.js`, the npm bin) then `npm run bundle` = `mcp-utils-bundle` (→ `dist/bundle.js`, the MCPB entry point). Its defaults are the fleet's: `dotenv` external, the `createRequire` banner, and the `zod/v4` alias — deliberate insurance: without it alltrails-mcp (#119) shipped a standalone bundle whose Zod failed to initialise at runtime. Don't pass `--no-zod-alias` without reproducing #119 first. `tests/server-boot.test.ts` boots the bundle alone, without `node_modules`.
- **Tool registration shape**: tools use `server.registerTool(name, { description, annotations, inputSchema }, handler)` with a full `z.object({ … })` in `inputSchema` — SDK **v2** takes a Zod object where v1 took a raw field object, so a tool copied from a pre-SDK-v2 revision of this repo will not register. Every tool sets `openWorldHint: true` (all of them call api.tempo.io); mutating tools set `readOnlyHint: false` plus an explicit `destructiveHint` chosen by the inverse test (pinned in `tests/tool-annotations.test.ts`).
- **Plan/account body builders**: `plans.ts` and `accounts.ts` define `buildPlanBody`/`buildAccountBody` (built on `buildOptionalBody` from mcp-utils, driven by `*_REQUIRED`/`*_OPTIONAL` field-name tuples) so create and update stay in sync — extend the tuple + the field schema, not each handler, when adding fields.
- **Timesheet action tools**: `projects.ts` registers `tempo_{submit,approve,reject,reopen,recall}_timesheet` from the `TIMESHEET_ACTIONS` table — they all `POST /4/timesheet-approvals/user/${accountId}/${action}` with the period as **query params** (`from` required, `to` optional) and an optional `{comment, reviewerAccountId}` body. Add an action to the table, not a sixth hand-written handler.
- **Search filters must match the spec's `*SearchInput` schema exactly.** Tempo silently ignores unknown body fields on its `/search` endpoints, so an invented filter doesn't 400 — it comes back as an *unfiltered* result set that looks like a working search. `tempo_search_accounts` (`ids`/`keys`/`statuses`/`global`) and `tempo_search_team_memberships` (`teamIds`/`accountIds`/`roleIds`) pin their allowed fields in a `*_SEARCH_FILTERS` tuple; check the schema in [`tempo-openapi.yaml`](https://apidocs.tempo.io/) before adding one.
- **Accounts are addressed two ways**: `GET /4/accounts/{id}` takes a **numeric id**, while `PUT`/`DELETE /4/accounts/{key}` take the **string key**. `tempo_get_account` therefore takes `id`, not `key`; `tempo_search_accounts(keys: [...])` resolves one to the other.
- **Root `.mcp.json` is project-scoped — never use `CLAUDE_PLUGIN_ROOT` in it**: it launches the published package (`npx -y tempo-api-mcp`, which `checkPackaging` requires). The root `.mcp.json` is only read when Claude Code is opened in this repo, and there `CLAUDE_PLUGIN_ROOT` is undefined — `${CLAUDE_PLUGIN_ROOT}/dist/index.js` becomes `/dist/index.js` and the server dies at startup (regressed in #205). `tests/server-boot.test.ts` guards it. To try a local build, run `npm run dev` or point a personal config at `dist/index.js`.
- **Plugin files**: `.claude-plugin/`, `manifest.json`, `server.json`, and `skills/tempo-api-mcp/SKILL.md` are for distribution channels (Claude Code plugin, MCPB, MCP Registry, ClawHub) — not part of the MCP runtime.
