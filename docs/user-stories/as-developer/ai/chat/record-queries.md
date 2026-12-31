# Record Queries via Natural Language

> **Feature Area**: AI - Chat - Record Queries
> **API Schema**: `src/domain/models/api/ai/chat.ts`

## US-AI-CHAT-RECORD-QUERIES: Query Records via Natural Language

**As a** developer,
**I want to** enable users to query table records through natural language in the chat interface,
**so that** non-technical users can access data without knowing SQL or API query syntax.

### How It Works

When `AI_PROVIDER` is configured, the chat API **natively** supports natural language queries. Users send questions to the chat API or page component. The platform auto-detects all tables and fields, and the user keeps asking in plain language — no SQL knowledge required.

> **Security note:** the AI never emits or executes
> free-form SQL. Internally, natural-language questions are answered through the
> **structured, table-scoped tool-calling interface** (`query_<table>` /
> `count_<table>` — see `tool-calling.md`): the model proposes structured
> `select` / `filters` / `sort` / `limit` arguments, and the server validates
> them and builds a parameterized, read-only, single-table query. Cross-table
> reads, writes, and DDL are therefore _structurally_ impossible, and the
> illustrative `SELECT …` strings below describe the _intent_ of each question —
> not SQL the model is allowed to produce. No YAML configuration is needed for
> query support.

### API

`/api/ai/chat` is auth-gated, and the **session cookie** is the only credential form Sovrium
accepts on `/api/*` — an `Authorization: Bearer` token authenticates nothing and yields
`401`. See
[`15-authentication-testing-strategy.md`](../../../../architecture/testing-strategy/15-authentication-testing-strategy.md).

```http
POST /api/ai/chat
Content-Type: application/json
Cookie: better-auth.session_token=<session-token>

{
  "message": "How many open tickets are there?",
  "context": {
    "table": "tickets"
  },
  "sessionId": "sess_abc123"
}
```

**Response**:

```json
{
  "reply": "There are 42 open tickets. Here's the breakdown by priority:\n- Critical: 5\n- High: 12\n- Medium: 18\n- Low: 7",
  "actions": [
    {
      "type": "query",
      "table": "tickets",
      "description": "Counted tickets where status = 'open', grouped by priority"
    }
  ],
  "sessionId": "sess_abc123"
}
```

### Example Queries

| Natural Language                                | Translated Query                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| "How many open tickets?"                        | `SELECT COUNT(*) FROM tickets WHERE status = 'open'`                 |
| "Show top 10 orders by revenue"                 | `SELECT * FROM orders ORDER BY total DESC LIMIT 10`                  |
| "What's the average order value this month?"    | `SELECT AVG(total) FROM orders WHERE created_at >= date_trunc(...)`  |
| "List customers who haven't ordered in 30 days" | `SELECT * FROM customers WHERE last_order_at < NOW() - INTERVAL ...` |
| "Which products have less than 5 in stock?"     | `SELECT * FROM products WHERE stock < 5`                             |

### Environment Variables

| Variable                 | Description                                     | Default |
| ------------------------ | ----------------------------------------------- | ------- |
| `AI_CHAT_MAX_QUERY_ROWS` | Max rows returned per chat query (safety limit) | `100`   |

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                                                                                       | Status |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-QUERY-001 | Chat translates "How many open tickets?" into a count query on the tickets table                                                                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-QUERY-002 | Chat translates "Show top 10 orders by revenue" into a sorted, limited query                                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-QUERY-003 | Chat translates "average order value this month" into an aggregation with date filter                                                                                                                                                                                                                                           | ✅     |
| APP-AI-CHAT-QUERY-004 | Chat returns formatted results with human-readable summaries                                                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-QUERY-005 | Chat respects table-level RBAC (user cannot query tables they lack read access to)                                                                                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-QUERY-006 | Chat respects field-level RBAC (hidden fields excluded from results)                                                                                                                                                                                                                                                            | ✅     |
| APP-AI-CHAT-QUERY-007 | Chat handles "no results" gracefully with a helpful message                                                                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-QUERY-008 | Chat limits result sets to prevent excessive data transfer (configurable via `AI_CHAT_MAX_QUERY_ROWS`)                                                                                                                                                                                                                          | ✅     |
| APP-AI-CHAT-QUERY-009 | Chat supports cross-table queries when user has access to both tables                                                                                                                                                                                                                                                           | ✅     |
| APP-AI-CHAT-QUERY-010 | Chat includes the `actions` array in response with query details                                                                                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-QUERY-011 | Chat rejects SQL injection attempts and only generates parameterized queries                                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-QUERY-012 | Chat supports follow-up questions using conversation context (e.g., "now filter by high priority")                                                                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-QUERY-013 | Chat scopes queries to `allowedTables` when configured on the page component                                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-QUERY-014 | Returns **404, not 403**, when a user queries a table outside their permissions (S1 anti-enumeration)                                                                                                                                                                                                                           | ✅     |
| APP-AI-CHAT-QUERY-015 | Chat logs all query operations in activity monitoring (read operations)                                                                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-QUERY-016 | Record queries answer on **both** dialects: the same counting question returns 200 on PostgreSQL and on SQLite, never a 500                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-QUERY-017 | A sentence-opening intent verb is never consumed as a filter value (no confident negatives)                                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-QUERY-018 | A genuine entity name still produces a filter: intent verbs are dropped, free-text filtering is not                                                                                                                                                                                                                             | ✅     |
| APP-AI-CHAT-QUERY-019 | A `group:` read grant lets chat query a table the bare role never names                                                                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-QUERY-020 | Chat counts the records of a table named with a hyphen or a space (the table stored under its derived name), never a 500                                                                                                                                                                                                        | ✅     |
| APP-AI-CHAT-QUERY-021 | A member granted a table only through an assignment role gets its rows from a chat query, as from the records API                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-QUERY-022 | A chat query lists and counts only the rows a row-level read rule shows the member, as the records API does                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-QUERY-023 | A chat query lists and counts no row its table has moved to the trash, as the records API does                                                                                                                                                                                                                                  | ✅     |
| APP-AI-CHAT-QUERY-024 | On a scope table, a chat count or total covers only the rows a grant admits, as the records API lists them                                                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-QUERY-025 | A chat figure, filter or sort never runs over a field the reader may not read, ruled to others or write-only                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-QUERY-026 | A chat query of a table the reader may read no field of is refused as one out of her reach, with no figure                                                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-QUERY-027 | A chat query of a table the records list admits the reader no row of (a table she may read no field of, a scope table on which she holds no grant) answers word for word as a query of a table out of her reach                                                                                                                 | ✅     |
| APP-AI-CHAT-QUERY-028 | A chat figure over a field a per-record grant opens covers the granted row, with the fields the records list shows the reader for it, while rows no grant admits stay out                                                                                                                                                       | ✅     |
| APP-AI-CHAT-QUERY-029 | One chat turn of a reader on a scope table reads her row grants for that table once, shared by the context, the tools, the write parser and the history replay, and the answer is the same                                                                                                                                      | ✅     |
| APP-AI-CHAT-QUERY-030 | In an app that declares no `auth`, a chat turn from a caller with no session reads exactly the tables and records, and triggers exactly the automations, that an anonymous visitor may reach through the records API and the automation trigger route; a table declared `read: [member]` answers it as a table out of its reach | ✅     |

### A chat query reads exactly the rows the records API reads (`-021`, `-022`)

A chat query resolves the caller's whole session, the role a `user_access` assignment gives her included, and applies the table's row-level rule to what it counts and lists. The rule: **a chat query reads the rows the records API would return to the same caller** — her assignment roles admit her, and her row-level rule narrows what she is told.

### A chat query never answers with a trashed row (`-023`)

A row moved to the trash is answered by the records API as missing, and left out of its lists and counts. The rule: **a chat query reads the live rows the records API reads**, never a row in the trash.

### A caller with no session in an app with no `auth` (`-030`)

An app may declare tables and automations without an `auth` block. A chat turn from a caller who holds no session is held to what an anonymous visitor may reach elsewhere: the records the records API lists for her, and the automations the trigger route starts for her. A table whose `read` names a role is out of her reach, and the chat answers a question about it word for word as it answers one about a table she may not read.

### Cross-dialect parity for the record tools

> **Every raw SQL statement behind the chat record tools MUST go through `executeRawTyped`** (`src/infrastructure/database/sql/dialect-execute.ts`). A bare `db.execute()` throws on SQLite — do not hand-roll a dialect branch at the call site.

`.execute()` exists only on the PostgreSQL client (`drizzle-orm/bun-sql`); the SQLite client (`drizzle-orm/bun-sqlite`) exposes `.run()` / `.all()` / `.get()` / `.values()` instead. `executeRawTyped` picks the right one and normalizes both to a single rows shape.

`DynamicRecordRepositoryLive` is the sole consumer of every SQL statement behind `/api/ai/chat`'s record tools, and its operations — `count`, `aggregate`, `list`, `insert`, `updateById`, `updateAll`, `delete` — all share one call shape. Going through the helper is what makes the assistant answer on SQLite, the default engine.

The overview's `records.total` (`ADMIN-DASHBOARD-OVERVIEW-010`) goes through the same helper.

`APP-AI-CHAT-QUERY-016` specs `count` as the representative operation (the simplest, and the one behind the most common question). The others share its call shape, so the single assertion tracks them all; the mutation-side tools are also exercised by `specs/ai/chat/record-mutations.spec.ts`.

### E2E Spec File

- `specs/ai/chat/record-queries.spec.ts`

### Implementation References

- **API Schema**: `src/domain/models/api/ai/chat.ts`
- **Query Translation**: `src/presentation/api/agents/chat-query.ts` (+ `chat-query-flow.ts`, `chat-tool-structured-query.ts`)
