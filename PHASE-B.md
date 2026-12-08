# Phase B: remove the forum from arra core (issue #3148)

Written at the end of phase A. Paths are in arra-oracle-v3 at `7f114445` (branch `feat/split-forum-3148`, core untouched);
`file:line` are measured there. Follow `docs/plugin-split/RECIPE.md` section 3. One core PR; the plugin repo is tagged first.

## 0. What phase A proved, what it found

Proved (`just test`, 89 tests; gate `scripts/plugin-split-gate.ts`: ok, 2 warnings):
- The loader and the catalog reader accept `plugin.json`; 8 handlers are named exports; no `@/` import; no file over 250 lines.
- Adoption: on a database built by core's whole journal with 2 closed threads and 2 messages (the live shape), the plugin loads
  `status: ok`, every row is equal field for field, `foreign_key_check` is empty, core's `__drizzle_migrations` is unchanged,
  `__plugin_forum_migrations` has 1 row, `plugin_tables` names `forum` for both tables, columns, keys and indexes equal core's,
  a second boot adds nothing. `0000_adopt.sql` on an empty database builds the same schema as core's journal.
- Parity: 61 requests to the 4 routes and 49 calls to the 4 tools answer the same status and JSON bytes as core (two temp databases, one
  fake clock, the two end identical row for row). Tenant reading equals core's over 19 header sets and 9 MCP cases.
- A real server (`ORACLE_DISABLE_EXTENSION=forum`, temp HOME and data dir, port 47893): the plugin serves `/api/thread*`,
  `/api/threads` and `/api/v1/...`; 23 requests give the same status codes as with core's forum on.

Found (decide before the core PR):

1. **BLOCKER, MCP tenant.** `src/mcp/server.ts:213-218` reads the tenant (argument, `/mcp` header, env), strips the argument
   (`src/mcp/tenant.ts:19-23`) and runs the handler inside `runWithTenant`. A plugin sees only the stripped args, so over MCP
   the plugin reads `ORACLE_TENANT_ID` and nothing else: a call with `tenant: "a"` would see every tenant's threads. Fix: take the
   tenant from `ctx.host.tenant` (`createHostTenant`, `src/plugins/sdk/members.ts:54` on `feat/plugin-host-3133`, built on the same
   async context) in `forum-tools.ts` and `forum-routes.ts`, then delete `forum-tenant.ts`. Do not delete core's tools before.
   Add a test: tool call inside `runWithTenant('a')` must not list tenant b's thread.
2. **Plugin routes skip the middleware chain.** `src/server.ts:124` mounts them after the route modules. Measured by diffing
   23 requests, core's forum on vs the plugin: statuses are identical, bodies are not. Core's answers go through response-format:
   `{"success":true,"data":{...},...fields}` and `{"success":false,"error":...}`; the plugin's are the bare body. Missing too:
   the security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Cache-Control: no-store`, `Referrer-Policy`), the
   `x-oracle-tenant` response header, `content-type` is `application/json;charset=utf-8` against `application/json`, and an
   unparsable JSON body answers the text `Bad Request` where core answers its 400 envelope. Clients: `frontend/src/api/forum.ts:26-31`
   unwraps both shapes; `tools/maw-plugin/index.ts:169-172` reads fields it also finds bare; `cli/src/plugins/thread*` was not
   checked. Owner decision: mount plugin routes inside the chain (the right fix, in core, for every wave), or accept the bare body.
3. **The db handle.** `forum-db.ts` opens `bun:sqlite` itself (one function). With #3133 declare `"host": { "needs": ["db", "tenant"],
   "write": ["db"] }`, build the stores from `ctx.host.db`, delete `forum-db.ts` and the `open` parameter of `createRouteHandlers`
   and `createToolHandlers` (tests inject a db through it, keep that seam).
4. **422 detail.** A body that breaks the schema answers arra's envelope with Elysia's `type, on, property, message, summary`
   only; `expected`, `found`, `errors` and `correlationId` are not reproduced (`forum-model.ts` `checkBody`). Accept or ask core
   for a `host.validationError(report)`.
5. **Timeout (answers the issue's open question).** `handleThreadMessage` is local sqlite only: nothing in the code reads or
   writes `issue_url`, `issue_number` or `synced_at` except as stored columns, there is no GitHub call. 5,000 ms is enough.
6. **`oracle-activity` guard**: section 2, item 6.

## 1. Plugin repo, before the core PR

- [ ] `gh repo create Soul-Brews-Studio/arra-forum --public` and push `main` (this folder is the repo; no push was done).
- [ ] Replace `forum-tenant.ts` and `forum-db.ts` by `ctx.host` (blockers 1 and 3), rerun `just check test`.
- [ ] Port the Forum page (section 4) and add `pages` and `menu` to `plugin.json`; add `ui` files; `tests/hygiene.test.ts` already
      refuses `pages`/`menu` today (its last test says so on purpose): change that test with the port.
- [ ] Record `tests/golden/<method>-<path>.json` from core at `7f114445` (the gate warns `golden is empty`); today the parity tests
      call core live, which needs `ARRA_DIR` in CI.
- [ ] Tag `v0.1.0`; `arra-plugins/index.json` entry (sorted, `bun check.ts` prints ok):
      `{ "name": "forum", "repo": "Soul-Brews-Studio/arra-forum", "provides": ["api","mcp","menu","page"], "description": "Threads between people and oracles: /api/thread(s), the oracle_thread tools and the Forum page.", "minArra": "<first core tag with #3132 and #3133>" }`
      (`provides` is `["api","mcp"]` until the page lands; the gate compares it with the manifest).
- [ ] `bun /opt/.../scripts/plugin-split-gate.ts . --url ... --tool ... --index <arra-plugins>/index.json`: zero warnings.

## 2. Core removals (one PR)

20 tracked files match `git ls-files | rg "(^|/)forum(/|\.)"`:

- [ ] delete `src/forum/{handler,types,validation}.ts` (207 + 173 + 51)
- [ ] delete `src/routes/forum/` (model, 4 routes, `routes.gen.ts`) and run `bun scripts/gen-routes.ts`
- [ ] delete `src/extensions/forum/{extension,routes}.ts`; `src/extensions/index.ts:6` (import) and `:32` (`BUILTIN_EXTENSIONS`);
      `src/extensions/routes.ts:14` (import) and `:38` (`'forum': forumRoutes`)
- [ ] delete `src/tools/forum.ts` (332 lines); `src/tools/mcp-manifest.ts:19` (import), `:59` (`forumHandlers`), `:99` (the map);
      `src/tools/index.ts:79-86` (two re-export blocks)
- [ ] `src/config/tool-groups-core.ts:12` (`TOOL_GROUPS.forum`), `:43` (`TOOL_PLUGINS.forum`), `:63` (`forum: true`): see R-group below
- [ ] `src/tools/mcp-rest-map.ts:144-147` (4 remoteable entries) and `:2` (`'thread-message' | 'thread-status'` body modes);
      `src/mcp/http-proxy.ts:93-98` (`thread-message`, `thread-status`): plugin tools are not served over Streamable HTTP
      (`src/mcp/http-policy.ts`), so keep the REST fallback working for the plugin's URLs or state that remote MCP loses the
      4 tools; the error for an absent plugin must read "plugin not installed", not "not found" (RECIPE R4)
- [ ] `src/mcp/guide.ts:22` still advertises `oracle_thread(message)`: say "when the forum plugin is installed" or drop it
- [ ] delete `src/db/forum-schema.ts` (48); `src/db/schema.ts:230` and `src/db/drizzle-schema.ts:6-7` (re-exports). Migrations
      `0000`, `0022`, `0023` stay: core's journal is never edited, and the adopt migration depends on it. `0013_forum_subdomain.sql`
      changes `menu_items`, not forum tables: stays (`tests/unit/routes/menu/menu-forum-subdomain.test.ts`)
- [ ] `src/openapi/index.ts:16` (tag `forum`); `docs/openapi.json` via `bun scripts/export-openapi.ts`
- [ ] `src/catalog/builtin.ts:83-85` (the `forum` def with its page and menu; or reduce to a stub, RECIPE section 4: the plugin
      keeps the name `forum`, so the saved on/off in `settings.plugin_state` and the settings carry over)
- [ ] `src/menu/frontend.ts:20` (legacy `/forum` item); regenerate `frontend/shared-ui/src/baked-menu.ts` (its `Forum` entry at
      `:54-58` comes from `GET /api/threads`' `menu: { group: 'main', path: '/', order: 40 }`); `src/menu/studio-nav.ts` follows the catalog
- [ ] **6. `src/db/oracle-activity.ts:20-23` reads `forum_messages LEFT JOIN forum_threads` with no guard** (it runs in the count
      worker, `src/db/count-worker.ts:12`, on `GET /api/oracles`, the hot path of `/map`). With adoption the tables always exist
      (core's `0000` creates them and is never edited), so today this cannot throw; it is a guard for a database where someone
      dropped them or a future core that stops creating them. The guard: before the `identities` query,
      `const hasForum = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='forum_threads'").get() && !!db.prepare("... name='forum_messages'").get();`
      build the first `UNION ALL` branch only when `hasForum` and bind `cutoff, ...tenantArg` only for the branches that are present
      (the three `.all(cutoff, ...tenantArg` groups change to a built list). Test: `tests/http/health/oracles.test.ts` plus one case
      that runs `DROP TABLE forum_messages; DROP TABLE forum_threads;` and expects the same `identities` minus `source: 'forum'`.
- [ ] frontend: `frontend/src/plugins/pages.tsx:15,28` (`ForumPage`); delete `frontend/src/pages/forum/` (ForumPage 104, forumModel 30,
      test 54) and `frontend/src/api/forum.ts` (91) after the port (section 4)
- [ ] `tests/build/file-size.test.ts:36` (`'src/tools/forum.ts': 332`: `GRANDFATHERED` may only shrink)
- [ ] `tests/build/route-clusters-mounted.test.ts`: `REQUIRED_SEGMENTS` `thread` and `threads`; delete them and say why in the PR
- [ ] `CLAUDE.md:82` names `src/routes/forum/` as the example route cluster, and `tests/docs/claude-md-claims.test.ts:57-59` asserts
      it exists: point both at another cluster (`src/routes/health/`)
- [ ] docs: `docs/mcp-tools.md:78-81` and `:135`, `README.md:118` ("37 tools": recount from `/api/v1/mcp/tools`), `docs/API.md`,
      `docs/http-api-reference.md`, `docs/architecture.md:63` (`routes/forum`), `docs/CLI-GUIDE.md`, `docs/ONBOARDING.md`
- [ ] `docs/RETIRED.md` row (columns `when | what | stopped | record (restore with) | succeeded by | why`): `src/routes/forum/` (4 routes),
      tools `oracle_thread*`, built-in def `forum` | route and tools removed from core at `<commit>` | `git checkout <last-commit-with-it> -- src/routes/forum src/forum src/tools/forum.ts` |
      `Soul-Brews-Studio/arra-forum` tag `v0.1.0` | the forum is one feature among many, owns two tables and a page, and installs without core releases. No table is listed as dropped: nothing is.

R-group: the group name `forum` is in `disabled_tools`/group config of existing installs. The plugin tools carry `group: "forum"` and
`enabledByDefault: true`, so `oracle_tools` can still switch them off; `tests/mcp/tool-registry-invariant.test.ts:12` (`forum: true`
in the group-flag list) and `tests/tools/tool-switch/always-on-survives-group-off.test.ts:5` must be rewritten on purpose for a
plugin-provided group (the invariant "every built-in tool is disableable" must say how a plugin's is).

## 3. Tests to move or change

Move to the plugin (already ported there as `store`, `parity-*`, `tenant`): `tests/forum/{handler-edge,types-edge}.test.ts`,
`tests/http/forum/{hardening,tenant-isolation}.test.ts`, `tests/http/threads/edge-cases.test.ts` (125 lines, not ported: port it),
`tests/mcp/http-proxy-{fetches-thread-read,fetches-threads,patches-thread-status,posts-thread-default-role,skips-thread-read-without-id,skips-thread-update-without-id}.test.ts`
(they pin core's REST fallback: keep them in core if the fallback stays).

Edit, stay in core: `tests/http/forum-traces.test.ts` (forum and schedule), `tests/http/input-validation-hardening.test.ts`,
`tests/http/errors/route-cluster-error-paths.test.ts`, `tests/http/tenant/http-isolation.test.ts`, `tests/http/health/oracles.test.ts`,
`tests/unit/integration/database.test.ts` (3 insert into `forumThreads` through `@/db/index.ts`: once the schema leaves core they cannot
compile: insert with raw SQL), `tests/http/plugins/catalog-set.test.ts:70` (`forum` as the sample built-in: use a fixture or another),
`tests/mcp/{http/streamable-auth.test.ts,support/server.ts,http-proxy-rest-map.test.ts,tool-registry-invariant.test.ts}`,
`tests/smoke/mcp-tool-listing.test.ts`, `tests/unit/{resolve-tool-name,tools/index,integration/mcp}.test.ts`,
`tests/unit/config/{tool-groups,tool-groups-config-source,tool-env-overrides}.test.ts`, `tests/server/{extension-registry,extension-routes}.test.ts`,
`tests/integration/{http-contract/clusters,settings-tools-mcp-round-trip}.test.ts`, `tests/http/settings/tools-mounted.test.ts`.
Find the rest with `rg -ln "forum|oracle_thread|forumThreads" tests` (the plugin-db tests use `forum` as a fixture name only: leave them).

Phase B gate on the integrated base (CLAUDE.md P9): `bunx tsc --noEmit`, `bun run build`,
`bun test --isolate tests/build/ tests/mcp/ tests/http/plugins/ tests/http/health/ tests/tools/ tests/unit/` and `tests/plugins/`,
then the plugin: `just check test`. Then the live checks below.

## 4. The Forum page (stays in core for phase A)

`ForumPage` (`frontend/src/pages/forum/ForumPage.tsx`, 104 lines) is React; it calls `frontend/src/api/forum.ts` (91 lines, it unwraps
the `{success, data}` envelope and also reads bare bodies, so blocker 2 does not break it). Port it when #3134 lands: either an `.mjs`
page module (DOM only, no `innerHTML`, `default.mount(ctx)`) at `/forum`, or a prebuilt React bundle. Move `forumModel.ts` (30) and its test
(54) with it. Manifest additions: `"pages": [{ "path": "/forum", ... }]`, `"menu": [{ "section": "workspace", "label": "Forum", "path": "/forum", "order": 10 }]`
(same as `src/catalog/builtin.ts:85`). The menu follows the install (RECIPE section 4): the built-in entry leaves `DEFAULT_NAV`.

## 5. Live checks after the core PR (temp data dir, never port 47790, never the live database)

- [ ] `oracle_mcp_list_tools` lists the 4 tools with the plugin installed and none without; `oracle_tools` can switch the `forum` group off.
- [ ] `GET /api/oracles` answers the same with the plugin on and with it removed.
- [ ] A database that has the 2 live threads: install the plugin, `GET /api/threads` shows `total: 2`; uninstall: the rows and
      `plugin_tables` stay; reinstall finds them (`docs/design/plugin-db.md`, "Never drops").
- [ ] Rerun the 23-request diff (core's forum on vs the plugin) and attach it; blocker 2 decides what must be empty.
- [ ] `maw` thread commands (`tools/maw-plugin/index.ts:169-172`) against the plugin.
