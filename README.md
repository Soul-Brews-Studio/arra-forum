# arra-forum

Threads between people and oracles for arra: four HTTP routes under `/api/thread` and `/api/threads`, four MCP tools (`oracle_thread`, `oracle_threads`, `oracle_thread_read`, `oracle_thread_update`), the Forum page, and the two tables behind them, `forum_threads` and `forum_messages`. It was built into arra core until arra-oracle-v3 epic #3128 (issue #3148) moved it out; it answers exactly what core's forum answered (`tests/golden/` holds core's answers byte for byte).

## Install

```
maw plugin install Soul-Brews-Studio/arra-forum
maw forum --help
```

Update: `maw plugin update forum`

No restart: arra picks the plugin up. Arra must be new enough for plugin-owned tables (#3132) and the host API (#3133, SDK `^0.2.0`): the plugin adopts core's two forum tables in place, so existing threads and their messages stay. Without the plugin installed, core answers the old URLs and the four tools with a 404 or an error that names this repo.

## Quick start

```
curl -X POST 127.0.0.1:47778/api/thread -H 'content-type: application/json' -d '{"message":"hello","title":"first"}'
curl 127.0.0.1:47778/api/threads
curl 127.0.0.1:47778/api/thread/1
curl -X PATCH 127.0.0.1:47778/api/thread/1/status -H 'content-type: application/json' -d '{"status":"closed"}'
```

Open `/forum` in the Studio for the page (Forum, in the workspace section of the menu). From a terminal: `arra-cli threads`, `arra-cli thread <id>`, and `maw arra thread <message>`.

| URL | handler | what it does |
|---|---|---|
| `POST /api/thread` | `threadCreate` | new thread or a message into one; 400 bad input, 404 unknown thread, 409 closed without `reopen`, 422 body that breaks the schema |
| `GET /api/thread/:id` | `threadGet` | the thread and its messages |
| `PATCH /api/thread/:id/status` | `threadStatus` | `active`, `answered`, `pending` or `closed` |
| `GET /api/threads` | `threadsList` | `?status=&limit=&offset=`, newest update first |

| MCP tool | handler | read-only |
|---|---|---|
| `oracle_thread` | `mcpThread` | no |
| `oracle_threads` | `mcpThreads` | yes |
| `oracle_thread_read` | `mcpThreadRead` | yes |
| `oracle_thread_update` | `mcpThreadUpdate` | no |

The `arra_*` aliases arra keeps resolving (`arra_thread`, ...) reach the same tools. The tools carry `group: "forum"` and are on by default; see Notes for how to switch one off.

## Configuration

There is no setting. What the plugin asks of arra is in `plugin.json`:

| key | value | why |
|---|---|---|
| `sdk` | `^0.2.0` | the host API arra checks the plugin against |
| `host.needs` | `db`, `tenant` | `ctx.host.db` is core's connection, `ctx.host.tenant` the caller's tenant |
| `host.write` | `db` | writes, limited by arra to the tables the plugin owns (`forum_threads`, `forum_messages`) |
| `db` | `migrations`, `tables`, `adopts` | the two tables are core's; `migrations/0000_adopt.sql` is core's DDL with `IF NOT EXISTS` |
| `pages`, `menu` | `/forum`, workspace / Forum / order 10 | the page is a prebuilt React bundle (`forum.page.mjs`, `forum.page.css`) |

The tenant of a call is not configured here: arra's HTTP chain reads the tenant headers and API keys, its MCP server reads the `tenant` argument, the `/mcp` header and `ORACLE_TENANT_ID`, and both run the handler inside that tenant. No tenant reads every tenant and writes `default`, like core.

## Notes

- **The tables are core's.** On a database that has them the adopt migration changes nothing and records itself, so existing threads survive. Uninstalling never drops them.
- **Same bytes as core.** Core answered through its middleware chain; a plugin route is answered as returned, so `forum-reply.ts` makes the same envelope (`{ success, data, ...fields }`, `{ success: false, error }`, the 422 with Elysia's whole report in `forum-report.ts`, the `x-oracle-tenant` header). Security and cache headers come from arra's route guard.
- **Two answers differ, and both are in arra's plugin plumbing, not here** (`tests/golden.test.ts` names them): a body that is not JSON answers the text `Bad Request` (core: its 400 envelope), and a wrong method (405) lists `GET, HEAD` and is `application/json;charset=utf-8`. The status is core's in both. An error answer from core also lacked `Cache-Control` and `Referrer-Policy`, which the route guard adds to every plugin answer.
- **Remote MCP.** Plugin tools are not served over Streamable HTTP (`/mcp`), so the four tools are no longer listed there; stdio MCP and the REST routes work. The tools run in the MCP process with its own connection to the same database.
- **Switching a tool off.** A plugin tool has no group switch: name it in `disabled_tools` of the tool config (`ORACLE_DISABLED_TOOLS` ignores names core does not know). `oracle_tools` and Settings > MCP tools do not list it.
- **A stale bundle fails a test.** After editing `ui/`, run `just build`; `tests/page.test.ts` compares `forum.page.mjs` with a fresh build.
- Old names for agents to find: `oracle_thread`, `oracle_threads`, `oracle_thread_read`, `oracle_thread_update`.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-oracle-v3 ../arra-oracle-v3 && (cd ../arra-oracle-v3 && bun install)
just check test
```

`just test` runs `bun test --isolate tests/` with `ARRA_DIR` (default `../arra-oracle-v3`: a checkout with the host API and `node_modules`). The tests load the plugin through arra's real loader and its real `createApp`, so they need that checkout; they fail, they do not skip, without it.

| test | proves |
|---|---|
| `hygiene`, `manifest` | 250-line files, no core imports, named exports, the URLs, tools, page and host block |
| `contract` | arra's real loader and catalog reader accept it; routes and tools answer through it; no host block, no handler |
| `adopt` | live threads and messages survive adoption; second boot is a no-op; the adopt SQL is core's schema |
| `golden` | 90 requests and 57 tool calls answer core's status, headers and bytes (`tests/golden/`, recorded from core with `just golden`) |
| `tenant`, `edge-cases` | a call as tenant `a` never sees tenant `b`, over MCP and HTTP; the closed-thread gate; malformed input |
| `cli` | `arra-cli thread` and `threads` work against the plugin |
| `store`, `page` | the data layer's edges; the page's view-model, bundle freshness and stylesheet |

`just e2e` starts a real arra server on a free port with a temp HOME and data dir and asks it the same requests with the plugin installed and without. `just build` rebuilds the page bundle.

Versioning: CalVer `yy.m.d-alpha.HMM`, `just calver` to bump.
