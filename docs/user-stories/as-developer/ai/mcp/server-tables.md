# Tables as MCP Tools

> **Feature Area**: AI - MCP - Server (Tables)
> **Schema**: `src/domain/models/app/tables/table.ts` (`permissions`, field rules)
> **E2E Spec**: `specs/ai/mcp/server-tables.spec.ts`

## US-AI-MCP-SERVER-TABLES: Every table the user may use is an MCP tool

**As a** developer,
**I want to** make every user-defined table reachable by an AI connected to a user account, exactly as far as that account may reach it through the records API,
**so that** AI assistants can read, list, create, update and delete records under the same roles, table permissions, field rules and row rules that govern the person, with no AI-specific key to declare and keep in step (DEC-1741).

### How It Works

When `MCP_ENABLED=true`, every entry in `app.tables[]` compiles into five MCP tools, one per operation: `read`, `list`, `create`, `update`, `delete`. Tool names follow the pattern `{appName}_{tableName}_{operation}` (e.g. `crm_contacts_list`, `crm_contacts_create`, `crm_contacts_delete`).

**What a caller is offered** is decided per account, by the evaluators the records API uses:

| Question                         | Answered by                                                                                                           |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Is the tool in `tools/list`?     | The table permission for that operation, on the account's role and groups (the records API's 404 rule)                |
| Which fields can a call touch?   | The field rules: a field the role may not read is absent from what read tools return; one it may not write is refused |
| Which rows does a call touch?    | The row rules, as for the records API                                                                                 |
| What does a refused call answer? | `-32601` `Tool not found: <name>` wherever the records API answers 404                                                |

A narrowing the person chose for their own delegation still applies on top: a read-only API key, or the "read only" access choice on the OAuth consent screen, offers the read and list tools only.

**Tool descriptions and hints are the engine's**: the description names the table and its fields; the hints follow the operation (see [server-annotations.md](server-annotations.md)).

**`aiAccess` is refused.** A config that declares it on a table is refused at validation with a sentence naming the key as removed and saying that every table a user may use is a tool for that user's AI. Tables that live outside the database (`tables/external-sources.md`) stay non-tools.

### Configuration Example

```yaml
tables:
  - name: contacts
    fields:
      - { name: name, type: single-line-text }
      - { name: email, type: email }
      - { name: notes, type: long-text }
    permissions:
      read: ['admin', 'member']
      create: ['admin', 'member']
      update: ['admin', 'member']
      delete: ['admin']

  - name: orders
    fields:
      - { name: customer_id, type: single-line-text }
      - { name: amount_cents, type: integer }
      - { name: status, type: single-select, options: ['pending', 'paid', 'refunded'] }
    permissions:
      read: ['admin', 'member']
      create: ['admin']
      update: ['admin']
      delete: ['admin']
```

A member's AI is offered `contacts` read, list, create and update, and `orders` read and list. An admin's AI is offered all ten tools.

### Tool Schema Conventions

Each generated tool follows the MCP `tools/list` shape:

```json
{
  "name": "crm_contacts_list",
  "title": "List contacts",
  "description": "List records from the contacts table. ...",
  "inputSchema": {
    "type": "object",
    "properties": {
      "filters": { "type": "object" },
      "limit": { "type": "number", "default": 20 },
      "offset": { "type": "number", "default": 0 },
      "sort": { "type": "array" }
    }
  },
  "annotations": {
    "readOnlyHint": true,
    "destructiveHint": false,
    "idempotentHint": true,
    "openWorldHint": false
  }
}
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                                                                  | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-TABLES-001 | With `MCP_ENABLED=true` and no AI-specific key in the config, every table a member's role may read appears in that member's `tools/list`, and a table her role may not read does not                                                                                                                       | ✅     |
| APP-AI-MCP-TABLES-002 | A config that declares `aiAccess` on a table (`true`, `false` or a block) is refused at validation, the message naming `aiAccess` as removed and saying that every table a user may use is now a tool for that user's AI                                                                                   | ✅     |
| APP-AI-MCP-TABLES-003 | A table whose permissions admit the caller to every operation exposes all five tools (`{app}_{table}_{op}`)                                                                                                                                                                                                | ✅     |
| APP-AI-MCP-TABLES-004 | A table whose permissions let a member read but not create, update or delete exposes ONLY the read and list tools to her: the create, update and delete tools are absent from her list, and calling one answers `-32601` `Tool not found: <name>`                                                          | ✅     |
| APP-AI-MCP-TABLES-005 | The generated tool name follows the pattern `{appName}_{tableName}_{operation}` (snake_case, app-name prefixed)                                                                                                                                                                                            | ✅     |
| APP-AI-MCP-TABLES-007 | A field the caller's role may not read is absent from every record the read and list tools return, and a create or update naming a field it may not write is refused as the records API refuses it, with no AI-specific key in the config                                                                  | ✅     |
| APP-AI-MCP-TABLES-010 | `tools/call` for `{app}_{table}_create` inserts a record and returns the created row                                                                                                                                                                                                                       | ✅     |
| APP-AI-MCP-TABLES-011 | `tools/call` for `{app}_{table}_list` returns one page of records, sized by `limit` and started at `offset`                                                                                                                                                                                                | ✅     |
| APP-AI-MCP-TABLES-012 | `tools/call` for `{app}_{table}_delete` performs the platform's standard soft-delete (sets `deleted_at`, not a hard DELETE)                                                                                                                                                                                | ✅     |
| APP-AI-MCP-TABLES-013 | When a `tools/call` write fails in the database (a duplicate value in a unique field, a record id of the wrong shape), the JSON-RPC error carries the same sanitised sentence the records API answers for that failure, never the database driver's text, a constraint name or the caller's id echoed back | ✅     |
| APP-AI-MCP-TABLES-014 | `tools/call` for `{app}_{table}_create` validates field values the way the records API does: a value the field type rejects (a malformed email, for example) is refused with `-32602` and the records API's sentence, and nothing is written                                                               | ✅     |
| APP-AI-MCP-TABLES-015 | A table named with a space (`Open Deals`) is exposed as tools with an underscore in its place (`crm_Open_Deals_list`), so every tool name keeps to the MCP name rule (letters, digits, `_`, `-`, `.`); the tools read and write the table, and their descriptions still name it `Open Deals`               | ✅     |
| APP-AI-MCP-TABLES-016 | After an MCP delete moves a row to the trash, the list tool omits it and the read tool answers it as missing                                                                                                                                                                                               | ✅     |
| APP-AI-MCP-TABLES-017 | An update through the MCP update tool fires the table's `update` webhooks and the automations a record update triggers, exactly as the same update through the records API does                                                                                                                            | ✅     |
| APP-AI-MCP-TABLES-018 | A tool call that meets an internal error answers a message telling the AI to follow the `sovrium-report-issue` skill and naming the request id, with no issue address and nothing the database said; a conflict the caller caused suggests no report                                                       | ✅     |
| APP-AI-MCP-TABLES-019 | An update tool call naming a `formula`, `rollup` or `autonumber` field, or clearing one with `null`, is refused as invalid params with `Cannot write to readonly field '<name>'`, as the records API refuses it, and writes nothing the call carried                                                       | ✅     |
| APP-AI-MCP-TABLES-020 | The create and update tools clean a `rich-text` value and check a `url` value as the records API does: an address that is not a web address is refused as invalid params with the field's message, and nothing is written                                                                                  | ✅     |
| APP-AI-MCP-TABLES-021 | `tools/call` for `{app}_{table}_list` refuses a `limit` outside 1 to 100 (0 included) and a negative `offset` with `-32602` and the records API's own sentence, exactly as the records API refuses them with 400, and lists nothing                                                                        | ✅     |
| APP-AI-MCP-TABLES-022 | A delete tool blocked by a `restrict` link answers a JSON-RPC error (`-32603`, data `{ "code": "CONFLICT" }`) whose message is the records API's own sentence, never a success. The row stays, and a row with no linked child is still deleted                                                             | ✅     |

### An MCP read never answers with a trashed row (`-016`)

The MCP table tools read through the records programs, so a row moved to the trash leaves the list tool and the read tool answers it as missing, exactly as the records API does. The list half is also held by `APP-AI-MCP-RBAC-010`; `-016` adds the read-by-id door.

### An MCP update fires what a records-API update fires (`-017`)

The update tool is the same write as a records-API `PATCH` reached over another transport, so it owes the same side effects: the table's `update` webhooks, the automations a record update triggers (with the record's previous values), the publication timestamp and the cleanup of a replaced attachment. The update tool runs the same update use-case the records API runs (`src/presentation/api/mcp/write-calls.ts`).

### An MCP update never writes a computed field (`-019`)

The update tool runs the records API's per-value update rules. A computed field — `formula`, `rollup`, `count`, `lookup`, `autonumber` — is refused by the update tool as by every records-API update door: invalid params (`-32602`) with the records API's sentence, and nothing of the call written (DEC-852).

### E2E Spec File

- `specs/ai/mcp/server-tables.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/tables/table.ts` (`permissions`, the field rules)
- **Visibility**: `src/presentation/api/mcp/tool-visibility.ts`, `src/presentation/api/mcp/caller-authority.ts` (the records API's evaluators)
- **Decision**: DEC-022 (MCP server availability via env vars); DEC-1741 (an AI does what its user can do)
- **Write-tool failure answers (APP-AI-MCP-TABLES-013..014)**: `runProgramAsToolResult` (`src/presentation/api/mcp/tool-call-helpers.ts`) routes a failure through `sanitizeError` (`src/presentation/api/runtime/error-sanitizer.ts`) and puts its `message` on the JSON-RPC error. The create and update tools apply the records API's field-value validation.
- **Page bounds (APP-AI-MCP-TABLES-021), DEC-1713 point 4**: `executeList` (`tool-call.ts`) checks `limit` (1 to 100, integer) and `offset` (0 or more, integer) with the records API's rule and sentences, answering `-32602` with that sentence.
- **A blocked delete is an error (APP-AI-MCP-TABLES-022), DEC-1714 point 4**: `runMcpRecordDelete` (`src/presentation/api/mcp/write-calls.ts`) answers a restrict violation with `toolFailure(-32_603, <sentence>, { code: 'CONFLICT' })`, the sentence being the one the records API answers.
