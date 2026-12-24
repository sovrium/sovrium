# MCP Automation Tools

> Let an AI client start an automation by name, and what a create, update or delete tool sets off in the app.

Use when the person asks: "let Claude send the quarterly report", "can the assistant run my automation?", "will my automations fire when Claude adds a record?", "Claude says the automation is still running".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
automations:
  - name: send-quarterly-report
    description: Email the quarterly sales report to the board. Use it once a quarter.
    trigger: { type: manual, label: Send the quarterly report, requiredRole: member } # admins only when omitted
    actions:
      - { name: remember, type: state, operator: set, props: { key: last_report, value: sent } }
```

The tool is `{app}_automation_send-quarterly-report`, titled by `label`. Its description is the automation's own `description`, so write it for the model: say when to start it.

## Constraints on who is offered it

- Exactly the accounts that may start it by name: its trigger's `requiredRole` (admins when unset), narrowed by `permissions.trigger`.
- A switched-off or paused automation is not offered until resumed. Called by name, it answers `-32601 Tool not found`, like a tool that does not exist, to every caller.
- An action template is never a tool: `{app}_action_<name>` answers `-32601 Tool not found`. To let a client run one, call it from an automation with a manual trigger.
- A read-only API key or a read-only OAuth connection is offered no automation.
- A manual automation writes as the caller. A record the table's rules exclude fails the step untouched.

## Constraints on runs and writes

- A run that outlasts the request returns `{ runId, status, message }`, with `status` `queued` or `running`. Read it later with `{app}_admin_automation_run_read` or `GET /api/automations/runs/{runId}`.
- A create, update or delete tool runs the same write as the records API: the table's webhooks and record automations fire for it as for a `POST`, `PATCH` or `DELETE`.
- A delete that a `restrict` link blocks is an error (`-32603`, data `{ "code": "CONFLICT" }`) carrying the records API's sentence, and the record stays.

## Prove it live

Ask the client to send the quarterly report as a member: its run appears in `{app}_admin_automation_runs_list` and the console's run history. As a viewer, the tool is missing from `tools/list`.
