# Scheduled Automations

> Run an automation on a schedule, written as a cron expression or in plain English, in the business's timezone.

Use when the person asks: "every Monday morning send me the week's orders", "remind clients who have not paid, every weekday at 9", "clean up old drafts every night", "on the first of the month, create the invoices".

## Operation

`add_automation` with `when: schedule`, a `schedule` in plain words and the `if` the records must meet; `do: email` or `do: set` runs once per matching record:

```bash
sovrium op add_automation --json '{"name": "Remind unpaid", "entity": "Orders", "when": "schedule", "schedule": "every weekday at 9:00", "if": [{"detail": "Status", "is": "equal-to", "value": "New"}], "do": "email", "to": "Customer email", "subject": "Order {Reference} awaits payment", "message": "Please pay."}'
```

## Config

```yaml
automations:
  - name: weekly-digest
    trigger:
      type: cron
      expression: '0 9 * * 1' # or: every monday at 9:00
      timezone: Europe/Paris
    actions:
      - name: digest
        type: email
        operator: send
        props: { to: owner@riverside.example, subject: 'Weekly digest', body: 'Your week starts.' }
```

<!-- sovrium:options CronTriggerSchema -->

## Constraints

- `expression` takes five cron fields, six with seconds, or plain English: `every 30 seconds`, `every 15 minutes`, `every 2 hours`, `every day at 18:00`, `every weekday at 9:30am`, `every weekend day at 10:00`, `every monday, wednesday and friday at 8:00`, `on the 1st of every month at 07:00`.
- Set `timezone` whenever the schedule follows working hours: `Europe/Paris` stays at 09:00 through daylight-saving changes, where `UTC` drifts an hour. Without it, the schedule reads `SOVRIUM_TIMEZONE` (UTC when unset).
- Refused: `@daily`, `@hourly`, `@weekly`. Write `0 0 * * *` or `0 * * * *`.
- Refused: a step of zero (`*/0`).
- A count must divide its unit: 1, 2, 3, 4, 5, 6, 10, 12, 15, 20 or 30 seconds or minutes; 1, 2, 3, 4, 6, 8 or 12 hours. The refusal names the nearest counts that work.
- A phrase outside the grammar fails `sovrium validate`, naming it. There is no "every other day" and no "last day of the month": write a cron expression.
- A day the month lacks is skipped (`on the 31st`).
- One run per tick, whatever the number of servers on one PostgreSQL database: the first server to claim the tick runs it.
- A server that cannot record its claim skips that tick, logs the cause and counts it as `automation_ticks_skipped_total`. The tick is not run late; the next one runs as usual.

## Prove it live

`sovrium validate` passes and names no schedule error. With a `run.json` of `{ "trigger": {} }`, `sovrium automations test weekly-digest --input run.json` runs it now and sends the email; the run history lists it under the trigger name `test`.
