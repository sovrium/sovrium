# Function/Tool Calling in Chat

> **Feature Area**: AI Chat - Tool Calling
> **Spec File**: `specs/ai/chat/tool-calling.spec.ts`

---

## US-AI-CHAT-TOOL-CALLING: Function/Tool Calling in Chat

**As a** developer,
**I want to** have the AI chat use function/tool calling to interact with application data through a **structured, table-scoped query interface** (never free-form SQL),
**so that** the AI can read records safely — with cross-table reads, writes, and DDL all structurally impossible — rather than emitting arbitrary SQL that the server executes verbatim.

### Architecture

```
User Message → AI Provider (with STRUCTURED tool definitions)
                    │
                    ▼
              AI returns tool_call (structured args)
                    │
                    ▼
   Sovrium VALIDATES structured args (security boundary)
        — RBAC checked, column enums re-validated —
                    │
                    ▼
   Server builds a parameterized, read-only, table-scoped query
        (reuses the existing safe query builder)
                    │
                    ▼
         Tool result (≤100 rows) sent back to AI
                    │
                    ▼
              AI returns final text response
```

### Structured Query Contract

The AI **never** receives or sends raw SQL. Each accessible table yields a
`query_<table>` tool whose parameters are a structured, scoped schema, plus a
`count_<table>` tool for aggregate counts:

| Param     | Shape                                                  | Notes                                                              |
| --------- | ------------------------------------------------------ | ------------------------------------------------------------------ |
| `select`  | `string[]` (enum = the caller's role-readable columns) | Restricted/admin-only fields are absent from the enum              |
| `filters` | `[{ field (enum), operator (enum), value? }]`          | Values are bound parameters; operators come from a fixed allowlist |
| `sort`    | `{ field (enum), direction: 'asc' \| 'desc' }`         | —                                                                  |
| `limit`   | `integer` 1..100 (default 50)                          | Hard server cap of **100** regardless of requested value           |

There is **no table-name argument** — `query_tickets` can only read `tickets`.
The server re-validates every argument as the security boundary; the enums only
_steer_ the model. Aggregation beyond `count_<table>` and joins/`OR` are outside
what the structured schema can express.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                                                                                            | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-TOOL-001 | Chat sends tool definitions to AI provider in request body                                                                                                                                                                                                                                           | ✅     |
| APP-AI-CHAT-TOOL-002 | Tool definitions advertise a STRUCTURED query schema (select/filters/sort/limit), not a free SQL string                                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-TOOL-003 | Tool definitions respect user RBAC (no tools for unauthorized tables)                                                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-TOOL-004 | A structured `count_<table>` tool returns an aggregate count (replaces free-SQL COUNT)                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-TOOL-005 | Tool execution result is sent back to AI as tool response message                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-TOOL-006 | Multi-step tool calling works (AI calls tool, gets result, calls another)                                                                                                                                                                                                                            | ✅     |
| APP-AI-CHAT-TOOL-007 | Tool execution respects RBAC permissions                                                                                                                                                                                                                                                             | ✅     |
| APP-AI-CHAT-TOOL-008 | An invalid structured argument is rejected with an error tool-result (not executed)                                                                                                                                                                                                                  | ✅     |
| APP-AI-CHAT-TOOL-009 | Tool calling is limited to configurable max iterations per turn                                                                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-TOOL-010 | Tool call actions are included in chat response `actions[]` array                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-TOOL-011 | Tool calls are logged in activity monitoring                                                                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-TOOL-012 | In a chat, an agent's `tools.tables` does not narrow the data tools: the model is offered the query and count tools of every table the person may read, including one the agent does not list, while `tools.actions` still decides the agent's non-data actions                                      | ✅     |
| APP-AI-CHAT-TOOL-013 | Cross-table reads are structurally impossible: `query_<table>` reads only its own table                                                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-TOOL-014 | Writes / DDL are structurally impossible: a tool call cannot mutate or drop data                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-TOOL-015 | Field-level read scoping: a restricted column is absent from the tool enum and result rows                                                                                                                                                                                                           | ✅     |
| APP-AI-CHAT-TOOL-016 | Row cap is enforced server-side at 100 regardless of the requested `limit`                                                                                                                                                                                                                           | ✅     |
| APP-AI-CHAT-TOOL-017 | The Ollama adapter puts `tools` on the wire, so the sovereignty-default provider is not tool-blind                                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-TOOL-018 | `local-first` precedence hijacks a configured cloud provider without disabling tool calling                                                                                                                                                                                                          | ✅     |
| APP-AI-CHAT-TOOL-019 | A `group:` read grant advertises the table as a tool and lets the emitted call run                                                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-TOOL-020 | A plain Mistral answer carrying `tool_calls: null` is returned as the chat reply                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-TOOL-021 | A table named with a space (`Open Deals`) is advertised as `query_Open_Deals` / `count_Open_Deals`, so every tool name keeps to the providers' function-name rule; a call to it reads the table and is reported against `Open Deals`                                                                 | ✅     |
| APP-AI-CHAT-TOOL-022 | A member granted a table only through an assignment role sees it advertised as a tool, and its call returns her rows, as the records API does                                                                                                                                                        | ✅     |
| APP-AI-CHAT-TOOL-023 | A chat tool call returns only the rows a row-level read rule shows the member, as the records API does                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-TOOL-024 | A chat tool call lists and counts no row its table has moved to the trash, as the records API does                                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-TOOL-025 | A chat tool call never lists, advertises or filters on a lookup into a table its reader may not read                                                                                                                                                                                                 | ✅     |
| APP-AI-CHAT-TOOL-026 | A chat tool call never lists, advertises or filters on a rollup, a count or a formula over a value of a table its reader may not read                                                                                                                                                                | ✅     |
| APP-AI-CHAT-TOOL-027 | A chat tool call never lists or filters on a lookup, or a formula over one, whose linked record a row-level rule hides from its reader                                                                                                                                                               | ✅     |
| APP-AI-CHAT-TOOL-028 | Each tool event of a streamed turn carries a preview for the reader: the arguments as indented JSON on the call, the result on its result                                                                                                                                                            | ✅     |
| APP-AI-CHAT-TOOL-029 | A preview longer than 2,000 characters is cut and marked cut, while the model is still handed the whole result                                                                                                                                                                                       | ✅     |
| APP-AI-CHAT-TOOL-030 | A field the reader may not read never reaches the stream: not in the result the model is handed, not in either preview                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-TOOL-031 | A call refused because of the reader's own permissions reads exactly like a call on a table the agent cannot reach                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-TOOL-032 | The arguments of a create or an update on the stream carry no value of a field the reader may not read, in the arguments field as in the preview                                                                                                                                                     | ✅     |
| APP-AI-CHAT-TOOL-033 | A write the database refuses for a value it cannot store in its column never repeats that value: not in the result the model is handed, not in the preview, not anywhere on the stream                                                                                                               | ✅     |
| APP-AI-CHAT-TOOL-034 | A write refused because a unique value is taken by a record a row-level rule hides from the reader reads exactly like any other refused write, and nothing on the stream says the value is taken                                                                                                     | ✅     |
| APP-AI-CHAT-TOOL-035 | An update or a delete whose filter names a field the reader may not read is refused like any other refused write, whatever rows the value matches, and changes nothing                                                                                                                               | ✅     |
| APP-AI-CHAT-TOOL-036 | An update or a delete by a filter on fields the reader may read reaches only the rows she may read, and a matching row a rule hides from her changes nothing in the answer                                                                                                                           | ✅     |
| APP-AI-CHAT-TOOL-037 | A count tool counts only the rows the records API lists its reader: the rows a grant admits on a scope table, and none of a table she may read no field of                                                                                                                                           | ✅     |
| APP-AI-CHAT-TOOL-038 | A create refused because a unique value is taken by a record the reader may read tells the model and the reader that the value given for that field is already taken, naming the field and never the value; a collision with a record a rule hides from her still reads like any other refused write | ✅     |
| APP-AI-CHAT-TOOL-039 | The model is offered no tool of a table the records list admits the reader no row of, and is offered the tools of a scope table on which a grant admits her some rows                                                                                                                                | ✅     |
| APP-AI-CHAT-TOOL-040 | A call to a tool of a table the records list admits the reader no row of answers the model word for word as a call to a tool of a table the app does not have, the table name aside, and reads nothing                                                                                               | ✅     |
| APP-AI-CHAT-TOOL-041 | An agent update or delete of a stored record the reader's records list does not admit answers exactly as one of a record that does not exist, and nothing is written                                                                                                                                 | ✅     |

A provider signals "no tool call" in one of two ways: OpenAI omits
`tool_calls`, Mistral sends `"tool_calls": null` on every plain answer. Both
mean the model answered directly, and the chat returns that answer as its reply.

### A chat tool reads exactly the rows the records API reads (`-022`, `-023`)

The tool list and the tool call take the caller's whole session, the role a `user_access` assignment gives her included, and read through the table's row-level rule. The rule: **a tool call returns the rows the records API would return to the same caller**.

### A chat tool never reads a trashed row (`-024`)

The rule for the `query_<table>` and `count_<table>` tools: **a chat tool reads the live rows the records API reads.**

### A chat tool never reads a related value its reader may not read (`-025` … `-027`)

The `query_<table>` and `count_<table>` tools read the same view the records API reads, with the same rules on the values it computes from another table: a lookup (`-025`), a rollup, a count and a formula over each (`-026`), and a value taken from a row a row-level rule hides (`-027`). The rule: **a tool call answers with the values the records API answers the same caller** — a lookup, rollup, count or formula over one that her read leaves out is neither listed, nor advertised, nor accepted as a filter.

### A tool card shows what the reader may read, and no more (`-028` … `-031`)

The chat window opens a tool's line onto what it was given and what it returned. So each tool event of a streamed turn (`POST /api/ai/chat/stream`) carries a preview for the person reading the chat, besides what the model sent and was handed:

- `tool_call` carries `input`: the arguments, as indented JSON (`-028`).
- `tool_result` carries `output`: the result, as indented JSON when it is JSON, as text otherwise (`-028`).

Both events decode against the wire schemas in `src/domain/models/api/ai/chat.ts`. A preview is at most 2,000 characters. A longer one is cut and carries `inputTruncated: true` or `outputTruncated: true`. The model is still handed the whole result, up to the 100-row cap (`-029`).

**What she may not read stays off the wire.** The tools of a chat turn run as the person chatting, so a read already leaves out the fields her role may not read. The previews are built from that read, never from a wider one filtered afterwards. No value of a field she may not read appears in `content`, in `output` or in `input`, not even a value she was allowed to write but not to read (`-030`). The `arguments` field follows the same rule (`-032`, below).

**A refusal reads like absence.** A call refused because of her own permissions reads exactly like a call on a table the agent cannot reach, in `content` and in `output` alike. Only the table name differs. The stream never tells her that a table she may not see exists, the same `404` rule the records API follows (`-031`).

### An agent's write reaches the stream as the reader may read it (`-032` … `-034`, `-038`)

The assertions read the stream body the reader's browser receives, not only the card (DEC-648).

- **`arguments` carries her projection** (`-032`). The `tool_call` event keeps its `arguments` field and its shape, and carries the arguments the model wrote with every field she may not read left out: the same projection as `input`, before any cut. A salary the agent fills from its own instructions, on a create or an update, is in no part of the stream.
- **A refused write repeats no value** (`-033`). When the database refuses a value its column cannot store, the model and the reader are handed one sentence that names the operation and the table, and at most the column. It never quotes the value and never carries the database's own words. Tested on PostgreSQL, whose typed columns refuse such a value; SQLite stores it as given.
- **A value taken where she cannot see is not a reason she is told** (`-034`). When the record holding the value is one a row-level rule hides from her, the refusal reads word for word like a refusal the database cannot attribute to a column.
- **A value taken where she can see is** (`-038`). When she may read the record holding the value, as the records API answers her its conflict, the model and the reader are told that the value given for the field is already taken, so the model can ask for another. The sentence names the field and never the value.

The operator's run history keeps the full failure, column and reason included, as for any automation step.

### An agent's update or delete reaches only what its reader may read (`-035`, `-036`)

Decision: DEC-649.
An agent's `record.update` and `record.delete` name their rows with a filter, and they run as the person the turn answers. The filter is resolved exactly as her own list is:

- **A field she may not read is not a filter** (`-035`). An update or a delete whose filter names such a field is refused before any row is resolved. The refusal reads word for word like any other refused write. It carries no count and no row id, and nothing is written, whatever rows the value would match.
- **The rows are hers to read** (`-036`). A filter on fields she may read resolves within the rows her row-level read rule shows her. A matching row the rule hides is neither updated nor deleted, and the answer is the one the same filter would give if that row did not exist.

### Environment Variables

> **Note**: AI chat tool calling is configured via environment variables, not app schema.

| Variable                      | Default | Description                       |
| ----------------------------- | ------- | --------------------------------- |
| `AI_CHAT_MAX_TOOL_ITERATIONS` | `5`     | Max tool call iterations per turn |

### Implementation References

- **Spec**: `specs/ai/chat/tool-calling.spec.ts`
- **Infrastructure**: Configured via environment variables (see table above)
