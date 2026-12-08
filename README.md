# arra-forum

Threads between people and oracles for arra: four HTTP routes under `/api/thread` and `/api/threads`, four MCP tools (`oracle_thread`, `oracle_threads`, `oracle_thread_read`, `oracle_thread_update`), and the two tables behind them, `forum_threads` and `forum_messages`. It answers exactly like the forum that is built into arra core today; phase A of moving it out (arra-oracle-v3 epic #3128, issue #3148).

## Install

```
maw plugin install Soul-Brews-Studio/arra-forum
maw forum --help
```

Update: `maw plugin update forum`

No restart: arra picks the plugin up. The server side needs Bun (it opens the arra database with `bun:sqlite`). Arra must be new enough to have plugin-owned tables (#3132): the plugin adopts core's two forum tables, and their rows stay.

## Quick start

While core still ships its own forum, core's routes and tools win over the plugin's (a fixed core route wins over a plugin route, and a plugin tool named like a built-in is dropped), so installing changes nothing yet. To see the plugin answer, switch core's forum off:

```
ORACLE_DISABLE_EXTENSION=forum bun src/server.ts        # in the arra checkout
curl -X POST 127.0.0.1:47778/api/thread -H 'content-type: application/json' -d '{"message":"hello","title":"first"}'
curl 127.0.0.1:47778/api/threads
curl 127.0.0.1:47778/api/thread/1
curl -X PATCH 127.0.0.1:47778/api/thread/1/status -H 'content-type: application/json' -d '{"status":"closed"}'
```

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

The tool names, descriptions and input schemas in `plugin.json` are core's, compared whole by `tests/parity-tools.test.ts`.

## Configuration

| variable | default | meaning |
|---|---|---|
| `ORACLE_DB_PATH` | | the database file; else `$ORACLE_DATA_DIR/oracle.db`, else `~/.arra-oracle-v2/oracle.db` |
| header `X-Oracle-Tenant` (also `X-Tenant-ID`, `X-Org-Id`) | none | the tenant of a request; none reads every tenant and writes `default`, like core |
| `ORACLE_TENANT_API_KEYS`, `ORACLE_TENANT_TOKENS` | | tenant API keys and per-tenant tokens, read the way arra's tenant middleware reads them |
| `ORACLE_TENANT_ID` (or `ORACLE_TENANT`) | | the tenant of an MCP call |

The loader hands a handler the manifest's own `config` only, so there is no `configSchema`.

## Notes

- **The tables are core's.** `plugin.json` has `db: { migrations, tables, adopts }` and `migrations/0000_adopt.sql` is core's DDL with `IF NOT EXISTS`: on a database that has the tables it changes nothing and records itself, so the two live threads and their messages survive. Uninstalling never drops them.
- **No page yet.** The Forum page is still React inside arra (`ForumPage`); it moves when plugin pages can be prebuilt bundles (#3134). Until then the plugin has no `pages` and no `menu`.
- **The database is opened by the plugin** (`forum-db.ts`, one function) because the handler context has no db handle until #3133.
- **A 422 is not Elysia's whole report.** A body that breaks core's schema answers 422 with arra's error envelope and the report's `type`, `on`, `property`, `message` and `summary`; its `expected`, `found` and `errors` arrays and the `correlationId` are not reproduced.
- **MCP tenant.** arra removes a `tenant` argument before a plugin sees it, so over MCP only `ORACLE_TENANT_ID` reaches the plugin today (PHASE-B.md, blocker 1).
- Handlers answer with a `Response`, so statuses and bytes match the core routes; MCP handlers answer `Error: <message>` with `isError`, like arra's MCP server does for a throw.
- Old names for agents to find: `oracle_thread`, `oracle_threads`, `oracle_thread_read`, `oracle_thread_update`, and the `arra_*` aliases arra keeps resolving.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-oracle-v3 ../arra-oracle-v3 && (cd ../arra-oracle-v3 && bun install)
just check test
```

`just test` runs `bun test --isolate tests/` with `ARRA_DIR` (default `../arra-oracle-v3`, a checkout with plugin-owned tables and `node_modules`). Core's own routes and tools are the oracle of the parity tests, so they need that checkout; they fail, they do not skip, without it.

| test | proves |
|---|---|
| `hygiene`, `manifest` | 250-line files, no core imports, named exports, the four URLs and tools |
| `contract` | arra's real loader and catalog reader accept it; routes and tools answer through the loader |
| `adopt` | two live threads and messages survive adoption; second boot is a no-op; the adopt SQL is core's schema |
| `parity-routes`, `parity-tools` | same status and bytes as core's routes and tools, two databases, one clock |
| `tenant`, `store` | tenant reading equals core's; core's own edge tests, ported |

`just e2e` boots a real arra server twice on a temp HOME and data dir (core's forum on, then off so the plugin answers), sends 23 requests and prints what differs; PHASE-B.md lists the differences it found.
