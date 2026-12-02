# Automations Overview

> A trigger (or a list of them) paired with an ordered list of actions. This page covers how data flows between steps, and what the whole run is bounded by.

An automation pairs a **trigger**, the event that starts it, with an ordered list of **actions**. The actions run in sequence and pass data forward through template variables.

```yaml
automations:
  - name: new-order-alert
    label: Notify the team about new orders
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      - name: notifyTeam
        type: email
        operator: send
        props:
          to: '{{trigger.data.owner_email}}'
          subject: 'New order {{trigger.data.id}}'
          body: 'Amount: {{trigger.data.amount}}'
    timeout: 60000 # milliseconds for the whole run
```

## Anatomy

An automation needs `trigger` (or a `triggers` list of up to ten, never both) and at least one action. `name` is its identity: its webhook URL and the target of a call from another automation use it.

`timeout` bounds the run, from 1000 to 3600000 milliseconds. Without one, a run gets 15 minutes; **Retry & Failure Handling** covers timeouts.

`aiAccess` lets an AI client start the automation through the MCP server. It needs a `manual` trigger.

:::details When an automation is refused

- `aiAccess` on an automation with no manual trigger is refused at load. Add a `manual` trigger.
- `sovrium import` writes each missing parameter as `{{todo.<name>}}` and sets `enabled: false`. Once you switch the automation on, `sovrium validate` and startup refuse it until every placeholder holds a real value, naming the step and the parameter.

:::

<!-- sovrium:options AutomationInputSchema depth=1 -->

## Template variables

Every string property of an action can insert runtime values.

| Source           | Syntax                     | Notes                                                                                                         |
| ---------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Trigger payload  | `{{trigger.data.field}}`   | What the trigger carried: a record row, a webhook body, form values                                           |
| Trigger          | `{{trigger.name}}`         | The trigger that started the run: its `name`, else its type; `{{trigger.type}}` is its type                   |
| Previous step    | `{{stepName.result}}`      | The output of any earlier action, by its `name`                                                               |
| Environment      | `$env.VAR_NAME`            | Resolved from the declared `env` block in the text you wrote, never in a value a template brings in           |
| Connection       | `$connection.NAME`         | Resolved credentials for an external service                                                                  |
| Helper functions | `{{helperName arg "lit"}}` | Text, number, date, logic and list helpers; nest with parentheses. Every helper is listed in Template Helpers |

A path that does not resolve renders empty. **Triggers Overview** lists what each trigger puts under `trigger`.

### What a later step reads about an earlier one

Every named step that ran also exposes `steps.<name>.durationMs`, `steps.<name>.status` (`completed`, or `failed` under `continueOnError`) and `steps.<name>.error.message`.

```yaml
- name: logFailure
  type: record
  operator: create
  props:
    table: sync_log
    data: { status: '{{steps.ship.status}}', took_ms: '{{steps.ship.durationMs}}' }
```

:::details Surprises in step values

- `durationMs` counts every retry attempt and wait. Measure one request on a step with no retry policy.
- `error.message` is the full reason the operator sees, even when the person who started the run sees only `Resource not found`. Write it only where every reader may know why the step failed. An `http` step adds `error.code`.
- An output that already holds `status` or `error` keeps its own, so `{{steps.ship.status}}` reads what a `code` step returned.

:::

## Who a run acts as

A run a person starts by hand (a manual trigger, a button, a webhook behind her session) acts as her: her table permissions, row rules and field audiences apply, and her account authors its writes. Any other run acts as the system. `runAs` names an account for those runs instead:

```yaml
automations:
  - name: file-orders
    runAs: ops-bot@acme.example # a literal address, never a template
    trigger: { type: webhook, method: POST }
    actions:
      - name: fileOrder
        type: record
        operator: create
        props: { table: orders, data: { reference: '{{trigger.data.body.reference}}' } }
```

A step that account may not do fails with `Resource not found` and writes nothing. A called automation acts as its own `runAs`, else as its caller.

:::details When `runAs` is refused

- The account must be active, verified, hold a role and not be waiting to enrol in two-factor. Until it is, each run fails before its next step with `Run refused: no active account holds '<address>' (runAs).`, and the server logs a warning at start.
- A `scope: user` connection is refused beside `runAs`. Auth steps such as `inviteUser` still act as the automation.

:::

## Concurrency

Each automation runs at most `concurrency.limit` runs at once and queues the rest in order. Without the block, `AUTOMATION_CONCURRENCY_DEFAULT` applies, `5` by default.

### Holding a burst

`concurrency.floodProtection` holds the runs past a threshold for an operator to review, for a partner that replays its whole queue at once.

```yaml
automations:
  - name: file-lead
    concurrency:
      floodProtection: { runs: 100, withinSeconds: 60 }
    trigger: { type: webhook, method: POST }
```

A held run reads `held`, runs no step and keeps its trigger data. A held webhook call answers `202` with `{ id, status: 'held' }`. Only starts nobody made by hand are held: webhooks, schedules, record events and form submissions.

Release or discard held runs from the shell:

```bash
sovrium automations held file-lead            # list them
sovrium automations held file-lead --release  # run them in arrival order
sovrium automations held file-lead --discard  # cancel them
```

`floodProtection.approvers` (`all-admins`, email addresses or role names) opens one approval request per burst instead. Approving releases the burst; rejecting discards it.

:::details Limits of flood protection

- A run held longer than `SOVRIUM_AUTOMATION_HELD_RUN_DAYS` (7 by default, 1 to 90) is discarded.
- A confidential automation cannot declare flood protection.
- Several server processes on one database may each admit one start at the threshold at the same instant.
- There is no HTTP route or console button to release held runs.

:::

## The blocks automations reach for

| Block         | Holds                                                     |
| ------------- | --------------------------------------------------------- |
| `automations` | The workflows themselves                                  |
| `actions`     | Reusable action templates, referenced by the `ref` action |
| `connections` | Stored credentials for authenticated HTTP and AI calls    |
| `env`         | Declared environment variables and secrets                |
