# Repeating Record Templates

> Let a record template create a record on a schedule, such as a weekly review every Monday morning.

Use when the person asks: "create a weekly review task every Monday at 9", "add a new invoice to check on the first of every month", "a recurring record", "repeat this task every week".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tickets
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: status, type: single-select, options: [triage, open, closed] }
    templates:
      - name: weekly_review
        values: { title: Weekly review, status: open }
        repeat: { cron: '0 9 * * 1', timezone: Europe/Paris } # Mondays at 09:00
```

## Constraints

- A template with `repeat` creates a record on its schedule, as the app. The record has no creator, and `$currentUser` writes nothing.
- `cron` has five fields with a single-number minute, so it runs at most once an hour; a cron running more often is refused at load.
- `timezone` is an IANA zone, the operator timezone (`SOVRIUM_TIMEZONE`, UTC when unset) by default. An unknown zone is refused at load.
- A local time the clocks show twice runs at its first occurrence. A skipped time runs at the first minute after the gap.
- A minute missed while the server was stopped is not made up.
- Two servers on one database create each minute's record once.
- The template's `values` and `children` behave as for any template: **Record Templates**.

## Prove it live

After the next Monday 09:00 in Paris, `GET /api/tables/tickets/records` lists one more `Weekly review` record, `open`, with no creator.
