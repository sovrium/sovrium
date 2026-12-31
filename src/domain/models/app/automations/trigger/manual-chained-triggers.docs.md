# Manual, Sub-Automation & Failure Triggers

> Run an automation on demand: from the chat, the MCP tool or its endpoint, with the input the caller gives and the role it needs.

Use when the person asks: "a sync I can run when I want", "let me start the import myself", "the AI should be able to run this", "only admins may launch it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: sync-inventory
    trigger:
      type: manual
      label: Sync inventory
      requiredRole: admin # the default
      inputSchema: { warehouse: { type: string } }
    actions:
      - name: fetchStock
        type: http
        operator: get
        props:
          url: 'https://shop.riverside.example/api/stock?warehouse={{trigger.input.warehouse}}'
```

<!-- sovrium:options ManualTriggerSchema -->

## Constraints on input

- Read `{{trigger.input.*}}`: every road fills it. The endpoint, MCP tool and chat also put the body's keys at `{{trigger.data.*}}`, the raw body at `{{trigger.data.body.*}}`. A page button or data form puts the same values at `{{trigger.data.*}}`.
- A table's button field gives `{{trigger.input.table}}`, `{{trigger.input.recordId}}` and `{{trigger.input.field}}`.
- A body whose only key is `input` hands that object to the run (`{"input": {"warehouse": "north"}}` reads at `{{trigger.input.warehouse}}`); beside other keys it reads at `{{trigger.input.input.*}}`.
- `{{trigger.inputData}}` resolves nowhere: `inputData` is the caller's property.

## Constraints on callers

- `POST /api/automations/{name}/trigger`, the MCP tool and the chat need the trigger's `requiredRole`, and `permissions.trigger` when declared. A refused caller gets the answer an unknown automation gets. `GET /api/automations` lists to non-admins only the manual automations they may start.
- A page button and a table's button field hold a declared `permissions.trigger` too.
- The endpoint waits and answers `200` with the result, or `202` with `{ runId, status }` two seconds before `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` (10 by default, so about 8 seconds). Read the outcome at `GET /api/automations/runs/{runId}`. Button fields, page presses and the MCP tool answer the same way.
- From a page button: **Automation Buttons on Pages**. One automation calling another, or reacting to a failed run: **Called and Failure Triggers**.

## Constraints on `revealWriteOnly`

- A run started by hand reads a write-only field as `***`. `revealWriteOnly: [integrations.api_token]` names the `table.field` values a maintenance run reads as stored; each reveal is written to the audit trail. A step can still send the value anywhere: grant it only to automations you trust as written.
- Accepted only beside `requiredRole`, only on fields with `writeOnly: true`, never on a schedule. A starter without the role is answered as if the automation did not exist.
- A called automation, a retry, a replay and a resumed run read `***`, as does every run when the audit entry cannot be stored. The run history and answers mask the value, in its escaped and encoded spellings too.

## Prove it live

`curl -X POST https://<app>/api/automations/sync-inventory/trigger -H 'content-type: application/json' -d '{"warehouse": "north"}'` as an admin answers `200` with the run's result; as a member, the unknown-automation answer.
