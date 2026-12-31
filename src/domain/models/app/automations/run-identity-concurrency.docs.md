# Run Identity and Concurrency

> Which account an automation's run acts as, how many runs go at once, and how a burst of starts is held for review.

Use when the person asks: "the automation can't write to that table", "run it as our ops account", "only one import at a time", "a partner replayed 500 webhooks at once, hold them".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: reference, type: single-line-text }]
automations:
  - name: file-orders
    runAs: ops-bot@riverside.example # a literal address, never a template
    concurrency:
      limit: 1 # one run at a time
      floodProtection: { runs: 100, withinSeconds: 60 }
    trigger: { type: webhook, method: POST }
    actions:
      - name: fileOrder
        type: record
        operator: create
        props: { table: orders, data: { reference: '{{trigger.data.body.reference}}' } }
```

## Constraints on `runAs`

- A run a person starts by hand (a manual trigger, a button, a webhook behind her session) acts as her: her permissions, row rules and field audiences apply, and she authors its writes. Any other run acts as the system, or as `runAs`.
- A step that account may not do fails with `Resource not found` and writes nothing. A called automation acts as its own `runAs`, else as its caller.
- The same role is read by a rule's `exemptRoles` (**Table Rules**): a run acting for an exempt role is free of that rule. A run acting as the system is bound by every rule.
- The account must be active, verified, hold a role and not be waiting to enrol in two-factor. Until then each run fails before its next step with `Run refused: no active account holds '<address>' (runAs).`, and the server warns at start.
- Refused beside `runAs`: a `scope: user` connection. Auth steps such as `inviteUser` still act as the automation.

## Constraints on concurrency

- At most `concurrency.limit` runs at once; the rest queue in order. Without the block, `AUTOMATION_CONCURRENCY_DEFAULT` (5).
- A limit of `1` holds across every server and through a config reload; a higher limit is per server. If the server running such a run dies, the next may start before the failed run's writes are undone (`onFailure: rollback`); they are undone shortly after.
- A run whose server stopped answering gives up its slot, and is closed as interrupted when the next starts. On PostgreSQL, a run whose connection died silently keeps its slot until PostgreSQL closes that connection.

## Constraints on `floodProtection`

- Past `runs` within `withinSeconds`, runs are held: `held`, no step run, trigger data kept. A held webhook call answers `202` with `{ id, status: 'held' }`.
- Only starts nobody made by hand are held: webhooks, schedules, record events, form submissions.
- `approvers` (`all-admins`, addresses or role names) opens one approval request per burst: approving releases it, rejecting discards it.
- In an app serving customer organisations, `runs` is counted for each apart: what one sends holds nothing of another, and its approval settles its own held runs. Runs of no organisation count together, answered by staff.
- Held longer than `SOVRIUM_AUTOMATION_HELD_RUN_DAYS` (7 by default, 1 to 90): discarded. A confidential automation cannot declare it. Several servers on one database may each admit one start at the threshold. No HTTP route or console button releases held runs.

## Prove it live

```bash
sovrium automations held file-orders            # list the held runs
sovrium automations held file-orders --release  # run them in arrival order
sovrium automations held file-orders --discard  # cancel them
```
