# Table List Tools Filter, Sort and Search

> **Feature Area**: AI - MCP Server
> **Schema**: `src/presentation/api/mcp/tool-compiler.ts`
> **E2E Specs**: none yet
> **Status**: `[ ]` Not Started: no change and no spec yet.

---

## Context

**The need.** An assistant reads an app's error and log tables over its MCP server. Its first questions are "the unresolved issues, newest first" and "this app's error lines of the last hour". A table's `_list` tool answers neither: it pages through the whole table in insertion order, so the agent reads every row to find the ten it needs.

**What exists.**

- The `{app}_{table}_list` tool advertises `limit` (1–100) and `offset` and nothing else (`tool-compiler.ts`, the `list` input schema). The handler reads `limit` and `offset` and ignores every other argument (`tool-call.ts`, `executeList`), after the caller's own row and field read rules.
- `APP-AI-MCP-TABLES-011` in `server-tables.md` holds the page: sized by `limit`, started at `offset`. Filter, sort and search are this story's to add.
- The engine's internal list tools already take `since`, `where` (equality, checked against the column's type before any query) and `after`, with refusals that name no value (`internal-list-arguments.ts`, `mcp-security.docs.md`).
- The records API already filters, sorts and searches (`filter`, `sort`, `?q=`; `records-api/filtering-sorting.md`), under the same read rules.

**The irreducible gap.** The table list tool's input schema and handler: accept a filter, a sort and a search, with the records API's vocabulary and the caller's read rules, and advertise them so a client can render them.

**Rejected alternatives.** A second filter grammar for MCP: the agent would learn two dialects for one table. The internal tools' `where` alone: equality only, which cannot say "the last hour" or "level is error or fatal".

**Decision.** Reuse the records API's filter (`and`/`or` of `field`, `operator`, `value`), its `sort` and its `q`; refuse a field the caller may not read exactly as the records API does.

---

## US-AI-MCP-SERVER-TABLES-LIST-QUERY: An agent asks a table for the rows it needs

**As a** developer whose tables an AI assistant reads over MCP,
**I want to** have the table's list tool take a filter, a sort and a search, like the records API,
**so that** the assistant asks for "unresolved, newest first" in one call instead of reading the whole table.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                             | Status |
| --------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | The list tool advertises `filter`, `sort` and `q` beside `limit` and `offset` in its input schema                     | [ ]    |
| _planned_ | A filter returns only the matching rows, and the same filter on the records API returns the same rows                 | [ ]    |
| _planned_ | A sort on a field orders rows inserted in a different order, newest first when asked                                  | [ ]    |
| _planned_ | A search returns the rows whose searchable fields contain the term                                                    | [ ]    |
| _planned_ | A filter or sort on a field the caller may not read is refused as invalid arguments, and the refusal repeats no value | [ ]    |
| _planned_ | A row the caller's row rules hide is never returned, whatever the filter                                              | [ ]    |

### Implementation References

- **Input schema**: `src/presentation/api/mcp/tool-compiler.ts` (the `list` branch)
- **Handler**: `src/presentation/api/mcp/tool-call.ts` (`executeList`)
- **Vocabulary to reuse**: the records API's filter, sort and search (`docs/user-stories/as-developer/records-api/filtering-sorting.md`)
- **Refusal style to reuse**: `src/presentation/api/mcp/internal-list-arguments.ts`
- **The paging criterion**: `APP-AI-MCP-TABLES-011` in `server-tables.md` in this directory, spec `specs/ai/mcp/server-tables.spec.ts`
