# MCP Admin Reads

> The admin API's own reads as MCP tools, automation run history first: who is offered them, what they hold back, and how a call is logged.

Use when the person asks: "ask Claude which automations failed today", "let my assistant read the run history", "can Claude see the console?", "what does Claude see of form submissions?".

## Operation

No operation ships for this yet: an admin's AI client calls the tools below once the operator sets `MCP_ENABLED=true`.

## Config

"Which runs failed in the last hour?" is one `tools/call`:

```json
{
  "name": "crm_admin_automation_runs_list",
  "arguments": { "status": "failed", "from": "2026-12-20T08:00:00Z" }
}
```

## Constraints on the automation tools

- `{app}_admin_automation_runs_list`: `GET /api/admin/automations/runs`; `status`, `automationName`, `triggerName`, `automationId`, `from`, `to`, `q` (searches the automation name and the failure message), `limit`, `cursor`, `page`.
- `{app}_admin_automation_run_read`: `GET /api/admin/automations/runs/:runId`; `runId`.
- `{app}_admin_automations_overview`: `GET /api/admin/automations/overview`; `period`: `24h` (default), `7d` or `30d`.
- `{app}_admin_automations_catalog`: `GET /api/admin/automations`; no argument.
- Run lists are newest first, `limit` runs from 1 to 200 (50 by default), and `nextCursor` is `null` on the last page. A `from` later than `to` is refused.
- An unknown run id and a malformed one get the same not-found error.

## Constraints on every admin read

- Each runs the same read as its admin endpoint, with the same filters and the same JSON body, for admin-tier credentials only. Every one is read-only and idempotent; none can retry, approve or change anything.
- They withhold what their endpoints withhold. Configuration reads never carry a credential; the environment read says whether a variable is set, never its value.
- Each call is logged with its argument names and the size of its answer, never the answer. A tool whose endpoint writes an admin audit event writes the same one, marked as coming through MCP (**Auth, RBAC and Rate Limiting**).
- Over OAuth they are listed only with the `console` scope. `MCP_EXPOSE_INTERNALS=false` removes them and refuses them by name, admins included.
- With `auth.passkeys.requireForAdmin` on, they answer only an OAuth token authorised from a passkey session.
- The OAuth callback and the export of one person's data have no tool. Use the console.

## Prove it live

Call `{app}_admin_automation_runs_list` with `status: "failed"` as an admin: it answers the same runs as the console's run history filtered on failed. As a member, the call answers `-32601 Tool not found`.
