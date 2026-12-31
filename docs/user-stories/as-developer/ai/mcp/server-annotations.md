# MCP Tool Risk Annotations

> **Feature Area**: AI - MCP - Server (Annotations)
> **Schema**: none: hints are the engine's (`src/presentation/api/mcp/tool-compiler.ts`)
> **E2E Spec**: `specs/ai/mcp/server-annotations.spec.ts`

## US-AI-MCP-SERVER-ANNOTATIONS: Compile risk hints onto generated MCP tools

**As a** developer,
**I want to** see every generated MCP tool carry risk hints (`readOnly`, `destructive`, `idempotent`, `openWorld`) that the engine derives from what the tool does,
**so that** AI clients (Claude Desktop, ChatGPT Dev Mode, Cursor) can decide whether to auto-approve a tool call or require explicit user confirmation, matching the risk profile of the underlying operation.

### How It Works

The MCP spec defines four annotation hints on tool definitions:

| Hint              | Meaning                                                                             |
| ----------------- | ----------------------------------------------------------------------------------- |
| `readOnlyHint`    | Tool only reads data; safe to auto-approve.                                         |
| `destructiveHint` | Tool performs destructive operations; clients should require explicit confirmation. |
| `idempotentHint`  | Calling the tool twice with the same args is safe (no duplicate side effects).      |
| `openWorldHint`   | Tool reaches outside the local app (external API, network call).                    |

**The hints are the engine's** (DEC-1741). No config value changes a hint. The engine derives each one from the operation:

**`readOnly` follows the verb**: `_read` and `_list` are always `readOnlyHint: true`, and `_create`, `_update` and `_delete` are always `readOnlyHint: false`. A write tool advertised as read-only is one a client may run without asking, so the verb always decides.

**Hints by operation**:

| Operation                     | `readOnly` | `destructive` | `idempotent` | `openWorld` |
| ----------------------------- | ---------- | ------------- | ------------ | ----------- |
| Table `read`                  | true       | false         | true         | false       |
| Table `list`                  | true       | false         | true         | false       |
| Table `create`                | false      | false         | false        | false       |
| Table `update`                | false      | true          | true         | false       |
| Table `delete`                | false      | true          | true         | false       |
| Internal `auth_*_list/read`   | true       | false         | true         | false       |
| Internal `system_*_list/read` | true       | false         | true         | false       |
| Manual automation             | false      | true          | false        | false       |

**A manual automation is never read-only and always destructive** (DEC-1741, amending DEC-1734 A4). The engine cannot see what a workflow will do: it may send mail, call another service or delete records. So an automation tool is `readOnlyHint: false` and `destructiveHint: true`, and a client asks the person before it runs one. There is no author override in either direction.

**A table tool's destructiveness follows the operation**: `update` and `delete` are `destructiveHint: true`, `create` is additive.

**Titles** (DEC-1734): every tool carries a `title`, the name a client shows a person. A table tool's title is a verb phrase on the table's name as declared (`List Open Deals`, `Read a record from Open Deals`, `Add a record to Open Deals`, `Change a record in Open Deals`, `Delete a record from Open Deals`), in the app's default language where the engine has its words (English otherwise), overridable through `languages.translations` like every engine word. A manual automation's title is its `label`, else its name read as words (`archive-record` → `Archive record`). Action templates are not tools (`server-actions.md`). A renamed table's tools take the new name and title from the next `tools/list`. A console tool's title is a phrase in the app's default language too (`Console: list the audit log`, `Console : lister le journal d’audit`); its name does not change.

**Names** (DEC-1734): a tool name is at most 64 characters of `A-Z a-z 0-9 _ -`, as Claude requires. The app prefix drops a leading `@` and turns any other character outside that set into `_` (`@acme/sales.v2` → `acme_sales_v2`). A name that fits is never changed. A longer one keeps its operation at the end and inserts a short hash of the full name (after its characters are made safe) before it (`{cut head}_{8 hex}_{operation}`), so two long names that share a beginning stay distinct and every name is the same on every boot. `sovrium validate` does not warn about long names.

**`MCP_CONFIRM_DESTRUCTIVE`** stays the operator's setting (default `true`). It changes nothing a tool's operation already sets: delete, update and automation tools are destructive either way.

### Configuration Example

Nothing to configure. A table and a manual automation compile into tools whose hints follow the tables above:

```yaml
tables:
  - name: invoices # read/list: readOnly; create: additive; update/delete: destructive

automations:
  - name: charge-card # manual: destructive, never read-only
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: chargeCard
        type: http
        operator: post
        props:
          connection: stripe
          url: https://api.stripe.com/v1/charges
          body: { amount: '{{trigger.data.amount}}' }
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ANNOT-001 | A `{app}_{table}_list` tool emits `annotations: { readOnlyHint: true, idempotentHint: true }` by default                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-AI-MCP-ANNOT-002 | A `{app}_{table}_delete` tool emits `annotations: { destructiveHint: true }` by default                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AI-MCP-ANNOT-005 | With `MCP_CONFIRM_DESTRUCTIVE=false`, every tool keeps the hints its operation sets: a `delete` tool and a manual automation's tool stay `destructiveHint: true` and a `create` tool stays `false`                                                                                                                                                                                                                                                                | ✅     |
| APP-AI-MCP-ANNOT-007 | On a table, `_read` and `_list` are always `readOnlyHint: true` and `_create`, `_update` and `_delete` always `readOnlyHint: false`, with no AI-specific key in the config                                                                                                                                                                                                                                                                                        | ✅     |
| APP-AI-MCP-ANNOT-008 | Every table and automation tool carries a `title` built from the names the app declares, in English by default: `List Open Deals`, `Read a record from Open Deals`, `Add a record to Open Deals`, `Change a record in Open Deals` and `Delete a record from Open Deals` for a table called `Open Deals`, and an automation's own `label`, else its name read as words (`archive-record` → `Archive record`)                                                       | ✅     |
| APP-AI-MCP-ANNOT-009 | In an app whose default language is French, a table tool's title is in French (`Lister Contacts`, `Supprimer un enregistrement de Contacts`), while the table's own name is kept as written                                                                                                                                                                                                                                                                       | ✅     |
| APP-AI-MCP-ANNOT-010 | Every tool offered to an administrator, the engine's own tools included, states a non-empty `title` and `readOnlyHint`, and every tool that is not read-only states `destructiveHint`; an `update` tool is `destructiveHint: true` by default and a `create` tool is not                                                                                                                                                                                          | ✅     |
| APP-AI-MCP-ANNOT-011 | In an app called `@acme-holdings/regional-sales-operations-workspace`, with a 63-character table name, two long table names sharing their first 50 characters and a 100-character manual automation name, every tool name is at most 64 characters of letters, digits, `_` and `-`, no two names are equal, each table tool name still ends in its operation, each long table's list tool lists that table's own rows, and every name is the same after a restart | ✅     |
| APP-AI-MCP-ANNOT-012 | A manual automation's tool is always `readOnlyHint: false` and `destructiveHint: true`, whatever its actions do                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-AI-MCP-ANNOT-014 | A console tool's `title` says what the tool does as a phrase in the app's default language (`Console : lister le journal d’audit` in a French app, `Console: list the audit log` otherwise), never the tool's English name                                                                                                                                                                                                                                        | ✅     |

### E2E Spec File

- `specs/ai/mcp/server-annotations.spec.ts`

### Implementation References

- **Compiler**: `src/presentation/api/mcp/tool-compiler.ts`, `src/presentation/api/mcp/served-tools.ts` (`titleOf`)
- **Env Schema**: `src/domain/models/process-env/mcp.ts` (`MCP_CONFIRM_DESTRUCTIVE`)
- **MCP Spec**: https://spec.modelcontextprotocol.io/specification/server/tools/#tool-annotations
- **Decision**: DEC-022 (MCP server availability via env vars); DEC-1734 (titles, hints, 64-character names); DEC-1741 (no author hints; automation tools always destructive)
