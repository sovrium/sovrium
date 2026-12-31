# Manual Automations as MCP Tools

> **Feature Area**: AI - MCP - Server (Automations)
> **Schema**: `src/domain/models/app/automations/automation.ts` (manual trigger, `requiredRole`)
> **E2E Spec**: `specs/ai/mcp/server-automations.spec.ts`

## US-AI-MCP-SERVER-AUTOMATIONS: Every manual automation the user may start is an MCP tool

**As a** developer,
**I want to** let every manual-trigger automation be called by an AI connected to a user account exactly when that account may start it through `POST /api/automations/:name/trigger`,
**so that** an AI assistant can invoke pre-built workflows (send report, create invoice, sync to an external system) by name, with no AI-specific key to declare and no second permission to keep in step (DEC-1741).

### How It Works

When `MCP_ENABLED=true`, every automation declared with `trigger.type: 'manual'` compiles into **one** MCP tool, named `{appName}_automation_{automationName}`, that wraps a single invocation of the automation engine.

**Offered exactly when the trigger route would admit the caller**: the tool is in `tools/list`, and `tools/call` runs it, when the automation is neither disabled nor paused and the account may start it by name (its `trigger.requiredRole`, the rule `POST /api/automations/:name/trigger` applies). Everywhere else the call answers `-32601` `Tool not found: <name>`, as the route answers 404. Automations with `record`, `cron`, `webhook` or `auth` triggers fire on their own and are never tools.

**Input parameters** are the trigger's own parameter schema.

**Description and hints**: the tool's description is the automation's `description`, or the engine's sentence naming it when it has none. The engine cannot see what a workflow will do (send mail, call another service, delete records), so an automation tool is always `readOnlyHint: false` and `destructiveHint: true`: a client asks the person before it runs one.

**Action templates are not tools** (`server-actions.md`). To let an AI start one, call it from a manual automation and set that automation's `requiredRole`.

**`aiAccess` is refused.** A config that declares it on an automation is refused at validation with a sentence naming the key as removed.

### Configuration Example

```yaml
automations:
  - name: send-quarterly-report
    description: Send the quarterly business report to a single recipient.
    trigger:
      type: manual
      label: Send Q-Report
      requiredRole: admin
    actions:
      - name: sendReport
        type: email
        operator: send
        props:
          to: '{{trigger.data.recipient}}'
          subject: 'Q{{trigger.data.quarter}} Report'
          body: '<p>Attached.</p>'

  - name: cleanup-soft-deleted
    trigger: { type: cron, expression: '0 3 * * *' }
    actions:
      - name: purgeSoftDeleted
        type: record
        operator: batchDelete
        props:
          table: contacts
          filter:
            conditions:
              - field: deleted_at
                operator: isNotEmpty
    # A cron automation is never a tool.
```

An admin's AI is offered `crm_automation_send_quarterly_report`; a member's AI is not, and a call by name answers `-32601`.

### Tool Schema Conventions

```json
{
  "name": "crm_automation_send_quarterly_report",
  "title": "Send Q-Report",
  "description": "Send the quarterly business report to a single recipient.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "recipient": { "type": "string", "format": "email" },
      "quarter": { "type": "string", "enum": ["Q1", "Q2", "Q3", "Q4"] }
    },
    "required": ["recipient", "quarter"]
  },
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": true
  }
}
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                                                    | Status |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-AUTOMATIONS-001 | With no AI-specific key in the config, a manual-trigger automation an admin may start appears in the admin's `tools/list` as `{app}_automation_{name}`                                                                                                                       | ✅     |
| APP-AI-MCP-AUTOMATIONS-002 | An automation with `enabled: false` is NOT in `tools/list` even with `MCP_ENABLED=true`, and a call by its name answers `-32601` `Tool not found: <name>`                                                                                                                    | ✅     |
| APP-AI-MCP-AUTOMATIONS-003 | A config that declares `aiAccess` on an automation, whatever its trigger, is refused at validation, the message naming `aiAccess` as removed and saying that every manual automation a user may start is now a tool for that user's AI                                       | ✅     |
| APP-AI-MCP-AUTOMATIONS-004 | A `record`-, `cron`- or `webhook`-trigger automation is never in `tools/list`, for an admin included, and a call by its would-be name answers `-32601` `Tool not found: <name>`                                                                                              | ✅     |
| APP-AI-MCP-AUTOMATIONS-006 | `tools/call` for an exposed manual automation runs the action chain and returns the engine's last-action output                                                                                                                                                              | ✅     |
| APP-AI-MCP-AUTOMATIONS-007 | A manual automation's tool is served with `readOnlyHint: false` and `destructiveHint: true`, whatever its actions, and its description is the automation's `description` when it declares one                                                                                | ✅     |
| APP-AI-MCP-AUTOMATIONS-008 | A manual automation with `trigger.requiredRole: 'admin'` is callable only by clients connected with the admin role                                                                                                                                                           | ✅     |
| APP-AI-MCP-AUTOMATIONS-009 | `tools/list` offers a connecting role exactly the automations that role may call: none it would be refused, none it may run                                                                                                                                                  | ✅     |
| APP-AI-MCP-AUTOMATIONS-010 | `tools/list` does not offer an automation an operator has paused, and offers it again once it is resumed                                                                                                                                                                     | ✅     |
| APP-AI-MCP-AUTOMATIONS-011 | A member who runs an automation through its tool reads each person a record step expanded with the address masked (`l•••@example.com`), while an admin reads it whole; the run itself keeps the full address                                                                 | ✅     |
| APP-AI-MCP-AUTOMATIONS-012 | A tool call whose run is still running when the request budget runs out returns, before the idle guard would cut the connection, a result that is not an error and carries the run id and its status, its text naming the admin tool that reads the run; the run completes   | ✅     |
| APP-AI-MCP-AUTOMATIONS-013 | A member's `tools/call` of an automation only an admin may start answers `-32601` `Tool not found: <name>`, exactly as a tool the server does not have, and names no role. The trigger route answers that member 404, as for an automation that does not exist. Nothing runs | ✅     |
| APP-AI-MCP-AUTOMATIONS-014 | A paused automation answers `-32601` `Tool not found: <name>`, exactly like a tool the server does not have. This holds for a caller who may run it, for one who may not, and for an admin. The trigger route answers 404, as for an unknown name. Nothing runs              | ✅     |

### The list is a promise about the call (`-009`)

A member's `tools/list` offers exactly the automations the call would run for her: both match the trigger's own `requiredRole` (an admin satisfies any, every other role only its own). A client reads the list as what it may do, so the two are one rule (DEC-215 point 4).

### E2E Spec File

- `specs/ai/mcp/server-automations.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/automations/automation.ts` (manual trigger, `requiredRole`)
- **Decision**: DEC-1741 (an AI does what its user can do; automation tools always destructive; description falls back to the automation's `description`)
- **List = call (009)**: `filterToolsForRole` (`src/presentation/api/mcp/routes.ts`) and the call path (`src/presentation/api/mcp/automation-call.ts` → `runManualAutomation`, `src/application/use-cases/automations/run-manual-automation.ts`) apply one rule to the same account role: `requiredRole` when declared, else `member` for a user-scoped connection, else `admin`.
- **Decision**: DEC-022 (MCP server availability via env vars); DEC-215 point 4
- **A refused or paused automation is an unknown tool (APP-AI-MCP-AUTOMATIONS-013, -014), DEC-1713 point 2 and DEC-1714 point 3**: `automationErrorToJsonRpc` (`src/presentation/api/mcp/automation-call.ts`) answers every refusal of a tool by name with `-32601` `Tool not found: <tool name>`, as `manualTriggerErrorResponse` (`src/presentation/api/automations/routes.ts`) answers 404 `Automation not found`.
