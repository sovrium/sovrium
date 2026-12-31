# Trigger Type: Manual

> **Feature Area**: Automations - Manual Trigger
> **Schema**: `src/domain/models/app/automations/trigger/manual.ts`

## US-AUTOMATIONS-TRIGGERS-MANUAL: Manual Trigger

**As a** developer,
**I want to** configure manual triggers that can be invoked via admin UI or API,
**so that** automations can be initiated on-demand by authorized users.

### Overview

The manual trigger enables admin-initiated workflow execution, either via a button in the admin interface or a direct API call. It supports an optional `label` for the admin UI button, an optional `inputSchema` (JSON Schema) for required input fields, and a `requiredRole` to restrict who can trigger the automation. When `requiredRole` is omitted, it defaults to `admin`.

### Configuration

```yaml
automations:
  # Simple admin-only export
  - name: export-all-data
    trigger:
      type: manual
      label: 'Export All Data'
      requiredRole: admin

  # Manual trigger with input schema
  - name: generate-report
    trigger:
      type: manual
      label: 'Generate Report'
      requiredRole: admin
      inputSchema:
        type: object
        properties:
          startDate:
            type: string
            format: date
          endDate:
            type: string
            format: date
          format:
            type: string
            enum: [pdf, csv]
        required: [startDate, endDate]

  # Member-accessible trigger (lower role)
  - name: request-data-export
    trigger:
      type: manual
      label: 'Request My Data Export'
      requiredRole: member

  # Minimal — defaults requiredRole to admin
  - name: clear-cache
    trigger:
      type: manual
      label: 'Clear Cache'

  # Maintenance run reading a write-only field as stored
  - name: backfill-auth-secrets
    trigger:
      type: manual
      label: 'Backfill missing secrets'
      requiredRole: admin
      revealWriteOnly: [apps.auth_secret]
```

### Reading a write-only field by hand (`revealWriteOnly`)

A run started by hand reads as its starter, so a write-only field reads `***` where a value is stored. A maintenance automation that must keep or rotate a secret names the fields its run reads as stored in `revealWriteOnly`, each written `table.field`. It is accepted only beside a declared `requiredRole` and only on fields declaring `writeOnly: true`; a schedule cannot carry it. The starter's role is checked on every road that starts the run (the trigger route, a table button, MCP), and a starter without it gets the answer an unknown automation gets, with no run. The values never stay: the run history, logs and answers carry `***`, and the audit trail records who started the run and the field names. The reveal's own criteria live with the write-only story ([`write-only-fields.md`](../../tables/permissions/write-only-fields.md), `APP-TABLES-WRITE-ONLY-042` to `-044`).

### Trigger Response

`POST /api/automations/{name}/trigger` returns the same body shape as the webhook trigger — both routes share the `triggerResultBody` mapper in `api/automations/routes.ts`. See [webhook.md → Default Trigger Response](./webhook.md#default-trigger-response) for the full field reference, including the `id` / `runId` dual-emission contract (`runId` is deprecated; new code should consume `id`).

The schema lives in `src/domain/models/api/automations/automations.ts` as `triggerResponseSchema`.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                         | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-MANUAL-001          | Manual trigger creates admin-invokable workflow via button or API                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-002          | Manual trigger supports optional label and requiredRole                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-003          | Manual trigger defaults requiredRole to admin when omitted                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-004          | The trigger route refuses a member an automation whose trigger permission names only admins, though its manual trigger admits members                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-005          | The MCP road neither offers nor runs for a member an automation whose trigger permission names only admins                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-006          | The automation listing answers a member only the manual automations she may start, and an admin every automation                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-007          | A run started over the trigger endpoint reads the posted body at `trigger.input`, and still at `trigger.data`                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-008          | A body whose only key is an `input` object hands that object to `trigger.input`                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-009          | A code step's `inputData` reads `trigger.input` in a run started over the trigger endpoint                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-010          | An automation whose manual trigger reveals a write-only field refuses a starter without its role on the trigger route and over MCP with the answer an unknown automation gets, and starts no run                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-011          | The audit entry of a start that reveals write-only fields names the road the start came through: `api` for the trigger route, `mcp` for an MCP tool, and `automation` for an automation's request to the app's own address, which also names that automation and its run                                          | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-012          | A trigger whose run waits behind its concurrency limit past the request budget answers `202` with `{ runId, status }`, `status` being `queued` or `running`; one that ends in time still answers `200` with its result, no request is cut, and every accepted run completes                                       | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-013          | A trigger whose run is still running when the request budget runs out answers `202` with status `running` before the idle guard would cut the connection, and the run completes with its output kept in the run history                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-014          | A page press whose run is still running when the request budget runs out answers `202` with `{ runId, status }` before the idle guard would cut the connection, and the run completes with its output kept in the run history                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-015          | On a page, an awaited automation button whose run outlasts the request budget reads "Started. It finishes in the background.", is given back enabled, and shows neither its `onSuccess` nor its `onError`; a fire-and-forget button on the same automation still shows its `onSuccess` once the start is accepted | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-016          | On a page, an awaited automation action in a table row whose run outlasts the request budget reads "Started. It finishes in the background.", and neither shows its `onSuccess`, follows its `navigate`, nor shows its `onError`                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-017          | In an app with no sign-in, a page press whose write is refused because another record holds the value reads `Resource not found` as the run's error, with and without a `retry` policy; what the run may write does not change                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-018          | On a page, a button placed as a card's action runs its automation for each reader the page draws it for; a member and a signed-out visitor it is not drawn for are answered as for an unknown automation, and nothing runs                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-019          | On a page, a button in a card's footer runs its automation for each reader the page draws it for; a member and a signed-out visitor it is not drawn for are answered as for an unknown automation, and nothing runs                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-020          | On a page, a button among an item's actions runs its automation for each reader the page draws it for; a member and a signed-out visitor it is not drawn for are answered as for an unknown automation, and nothing runs                                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-021          | On a page, a button in an item's footer runs its automation for each reader the page draws it for; a member and a signed-out visitor it is not drawn for are answered as for an unknown automation, and nothing runs                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-022          | On a page, a button in a sheet's footer runs its automation for each reader the page draws it for; a member and a signed-out visitor it is not drawn for are answered as for an unknown automation, and nothing runs                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-023          | On a page, a button in a dialog's footer runs its automation for each reader the page draws it for; a member and a signed-out visitor it is not drawn for are answered as for an unknown automation, and nothing runs                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-024          | On a page, a button in a container inside a card's footer starts its automation for each reader the page draws it for; a member and a signed-out visitor it is not drawn for are answered as for an unknown automation, and nothing runs                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-025          | A row action in a table column kept for a `capability` runs for whoever holds it; a member whose table has no such column is answered as for an unknown automation, whether or not her request names the row, and nothing runs                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-026          | A button in a dialog runs for a reader whose page draws a button opening that dialog; a member and a signed-out visitor whose page draws none are answered as for an unknown automation, and nothing runs                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-027          | A page button whose automation declares `permissions.trigger` runs for those it names alone: a role list, everybody signed in (`authenticated`), or everybody, signed-out visitors included (`all`)                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-028          | A table's button field whose automation declares `permissions.trigger` runs for those it names alone, though the trigger's `requiredRole` asks for less; anyone else is answered as for an unknown button, and nothing runs                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-029          | A person the automation's `permissions.trigger` no longer names still reads the run she started, and replaying it is answered as an unknown run                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-MANUAL-REGRESSION-2 | Every road and the listing honour a trigger permission that narrows a manual trigger                                                                                                                                                                                                                              | ✅     |

### A run that outlasts the request, on every road (`-012` to `-016`)

Every road that starts a run answers within the request budget or names the run: the trigger endpoint (`-012`, `-013`, and a schedule run on demand, `APP-AUTOMATION-TRIGGER-SCHEDULE-023`), a table's button press, the page press (`-014`) and the MCP tool (`APP-AI-MCP-AUTOMATIONS-012`). The page's script reads a `202` from the page press as "started, not finished": an awaited button can promise no outcome yet, so it says the run goes on in the background and runs neither its success nor its error handling (`-015`); a fire-and-forget button only ever promised the start, so it shows its success. An automation action in a table row answers the same way as a button (`-016`): an awaited one neither toasts its success nor follows its `navigate` on a `202`. The French reading of that sentence is `APP-I18N-UI-STRINGS-116`. A page press needs the page's script: a button whose action is `automation` has no native form post, and none is added.

### What a press reads in an app with no sign-in (`-017`)

An app without an `auth` block has no administrators, so whoever presses its buttons reads what any starter who is not an administrator reads: a write refused because another record holds the value answers `Resource not found` (DEC-2037). Only the answer is concerned. The run still acts as the system, so it writes in tables no caller may touch.

### Who may start it, on every road

A caller starts a manual automation by name from three places: the trigger
route (`POST /api/automations/{name}/trigger`), the MCP tool an AI client
calls, and the AI chat. On every one of them two rules hold, both
judged on the caller's role: the trigger's `requiredRole` (`admin` when
omitted), and — when declared — `permissions.trigger`, which can only narrow
who may start it, never widen it. A caller either rule refuses gets the answer
an unknown automation gets, and no run starts.

A page button and a table's button field are two more places (`-027`, `-028`).
A declared `permissions.trigger` and a declared `requiredRole` hold there too.
One rule differs on a page: when the trigger names no role, the `admin` default
gives way to the page's own `access`, since placing the button there is the
grant. `permissions.trigger: all` admits a signed-out visitor of a public page;
`authenticated` and a list of roles do not. The page still draws the button to
whoever its `visibility` shows it to: say it there too, so nobody is offered a
button that answers her as an unknown one.

Starting a run over is starting it: whoever the two rules no longer admit still
reads the runs she started, and may neither replay nor cancel them (`-029`).

The automation listing (`GET /api/automations`) follows the same rule: a
caller who is not an admin reads only the manual automations she may start.
An admin reads every automation, with every webhook secret redacted.

### A press is answered where the page draws its button (`-018` to `-026`)

A page button starts its automation for a reader the page draws that button for, and for nobody else. The page and the press read the page the same way, so three things hold:

- **Every place a component keeps other components counts**: its children, its footer, its actions, its media, the card of a gallery or a kanban, the parts of a named slot (`APP-COMPONENTS-SLOT-014`, `-015`). A button drawn in one of them runs; a button left out of one is not there, whether it is hidden itself or anything around it is. In the card of a gallery the browser sends one kind of press, the one that adds or removes the reader's own row: a button there that names an automation is drawn and does nothing.
- **A column kept for a `capability` takes its row actions with it** (`-025`).
- **A dialog, a sheet or a drawer nobody on the page can open is not on the page**, and neither are its buttons (`-026`).

A summary written by AI (`APP-AI-CHAT-VIEW-SUMMARY-017`) and an emailed export (`APP-AUTOMATION-CONNECTION-177`) follow the same reading. What depends on the row or on the address of the page (`record`, `query`, `declares`, `runtime`) is not asked of a press: it decides what is drawn, not who may act. Decision: DEC-2165.

### Which road a reveal came by (`-011`)

A start that reveals write-only fields is recorded in the audit trail before any step runs: who started it, the run, and the names of the fields. The entry also says which road the start came through, in its `transport`:

- `api` for the trigger route, and for a button or a page press, which reach it the same way;
- `mcp` for a tool an MCP client calls;
- `automation` for a request one of the app's own automations made to the app's own address (answered in-process). The entry then names, under `metadata.calledBy`, the automation that made the request and its run, so an operator can open the run that asked.

The person is still the actor: an automation that starts a revealing run does it with a person's credential (an API key), and that person answers for the reveal. The road says how the credential was used. In the console the Transport column reads "API", "MCP" or "Automation".

### Where a run reads its input (`-007`, `-008`)

Every road that starts a manual automation fills `trigger.input` with what the run was given (DEC-405), so `{{trigger.input.id}}` reads the same value whichever road started it.

- **By name** — the trigger endpoint, the MCP tool, the chat: the input is the body object. When the body's only key is `input` and it holds an object, that object is the input instead, so a client that wraps its arguments is read the same way.
- **A page press** (button, alert-dialog confirm, data form, and a row action that runs an automation): the input is the `inputData` the page sent.
- `{{trigger.data.*}}` and `{{trigger.data.body.*}}` keep resolving on every road, with the body exactly as posted, wrapper included.
- `{ "inputData": { … } }` posted to the trigger endpoint is not unwrapped: `inputData` is the page's envelope, and over the API it is an ordinary key, read at `{{trigger.input.inputData.*}}`.
- The input reaches a code step too (`-009`): `{{trigger.input.*}}` written in a code step's `inputData` resolves for a run started by name, so `context.inputData` holds the posted values.

### A file a run produces

A manual automation whose code or file step builds a file keeps it in the run record. The answer to the press hands no download to the person who started it (DEC-050).

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/manual.ts`
- **Index**: `src/domain/models/app/automations/trigger/index.ts`
- **E2E Spec**: `specs/automations/triggers/manual.spec.ts`
