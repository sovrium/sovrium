# Manual, Sub-Automation & Failure Triggers

> The three triggers no external event and no schedule starts: an operator deciding, another automation delegating, and a run failing.

## Manual trigger

A manual trigger runs when someone presses a button, asks the chat, or calls `POST /api/automations/{name}/trigger`.

```yaml
trigger:
  type: manual
  label: Sync inventory
  requiredRole: admin # the default
  inputSchema: { warehouse: { type: string } }
```

<!-- sovrium:options ManualTriggerSchema -->

### Where the input lands

Read `{{trigger.input.*}}`: every road fills it.

| Started by                                                     | Input read at                                                                                                                    |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/automations/{name}/trigger`, the MCP tool, the chat | **`{{trigger.input.*}}`**: the request body's keys, also at `{{trigger.data.*}}`, with the raw body at `{{trigger.data.body.*}}` |
| A page button, alert-dialog confirm or data form               | **`{{trigger.input.*}}`**, and the same values at `{{trigger.data.*}}`                                                           |
| A table's button field                                         | **`{{trigger.input.table}}`**, **`{{trigger.input.recordId}}`** and **`{{trigger.input.field}}`**                                |

```bash
curl -fsS -X POST /api/automations/sync-inventory/trigger -d '{ "warehouse": "north" }' # {{trigger.input.warehouse}}
```

:::details When the input lands somewhere else

- A body whose only key is `input` hands that object to the run: `{"input": {"warehouse": "north"}}` reads at `{{trigger.input.warehouse}}`. Beside other keys, it reads at `{{trigger.input.input.*}}`.
- `{{trigger.inputData}}` resolves nowhere: `inputData` is the caller's property.

:::

### From a page button

A component with `action: { type: automation, name }` runs that manual automation under the page's `access` rule. A declared `requiredRole` still applies; the implicit `admin` default does not.

```yaml
- type: button
  content: Sync now
  action:
    type: automation
    name: sync-inventory
    await: true # the toast reports how the run ended
    onSuccess: { toast: { message: Inventory synced } }
    onError: { toast: { message: The sync failed } }
```

Without `await`, `onSuccess` shows as soon as the run is accepted. **Interactions & Auto-Save** covers what the button shows while it works.

:::details When a press runs nothing

- The automation is not manual, no page names it, it is paused or `enabled: false`: answered as an unknown name.
- The button is hidden from the caller by `visibility` (on it or a container). The `record`, `query`, `declares` and `runtime` gates are not access controls.
- A press with no session runs as a guest: its record steps get only what a signed-out visitor may do, and fail with `Resource not found` past that. A public button that creates records needs `create: all` on the table.

:::

### By name: the endpoint, the MCP tool and the chat

A caller needs the trigger's `requiredRole`, and the automation's `permissions.trigger` when declared. A caller either refuses gets the answer an unknown automation gets. `GET /api/automations` lists to non-admins only the manual automations they may start.

The endpoint waits for the run and answers `200` with its result, or `202` with `{ runId, status }` after about 8 seconds. Read the outcome at `GET /api/automations/runs/{runId}`.

:::details When the answer comes back early

The early `202` comes two seconds before `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` (10 by default). Widening it widens the wait. Table button fields, page presses and the MCP tool answer the same way.

:::

### Reading a write-only field

A run started by hand reads a write-only field as `***`. `revealWriteOnly` names the `table.field` values a maintenance run reads as stored.

```yaml
trigger:
  type: manual
  requiredRole: admin
  revealWriteOnly: [integrations.api_token]
```

Only that run reads the values, and each reveal is written to the audit trail. A step can still send the value anywhere, so grant it only to automations you trust as written.

:::details When a reveal is refused or masked

- Accepted only beside `requiredRole`, only on fields with `writeOnly: true`, and never on a schedule.
- A starter without the role is answered as if the automation did not exist.
- A called automation, a retry, a replay and a resumed run read `***`. So does every run when the audit entry cannot be stored.
- The run history and answers mask the value, in its escaped and encoded spellings too.

:::

## Automation-call trigger

`automation-call` makes an automation callable from another, the basis of sub-workflows.

```yaml
trigger:
  type: automation-call
  inputSchema: { customerId: { type: string } } # omitted: anything is accepted
```

<!-- sovrium:options AutomationCallTriggerSchema -->

The callee reads `{{trigger.input.*}}`, `{{trigger.caller}}` and `{{trigger.depth}}`. The caller's `maxDepth` (10 by default) stops a chain that calls itself. **Sub-Workflow Actions** covers calling and returning.

## Automation-failure trigger

`automation-failure` fires after a watched automation fails, so one automation handles failures for several.

```yaml
trigger:
  type: automation-failure
  automations: [nightly-sync, billing-run] # omit to watch every automation
```

<!-- sovrium:options AutomationFailureTriggerSchema -->

It cannot change the failed run; recovery inside a run is **Retry & Failure Handling**.

:::details When a failure trigger is refused

`automations: []` is refused. Omit the key to watch every automation.

:::
