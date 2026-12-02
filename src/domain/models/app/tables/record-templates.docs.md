# Record Templates

> Give a new record its starting values and its sub-records (a checklist, the tasks of a project), mark one template as the default, and let a template create a record on a schedule.

A template sets several starting values at once, and can create child records with the new one. A bug report arrives in triage with its two checks.

```yaml
tables:
  - id: 1
    name: tickets
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: status, type: single-select, options: [triage, open, closed] }
      - { id: 3, name: reporter, type: user }
      - { id: 4, name: reported_on, type: date }
    templates:
      - name: bug_report
        label: Bug report
        default: true
        values: { status: triage, reporter: $currentUser, reported_on: $today }
        children:
          - table: checks
            field: ticket
            records:
              - { label: Reproduce }
              - { label: Write a failing test }
      - name: weekly_review
        values: { title: Weekly review, status: open }
        repeat: { cron: '0 9 * * 1', timezone: Europe/Paris }
  - id: 2
    name: checks
    fields:
      - { id: 1, name: label, type: single-line-text, required: true }
      - {
          id: 2,
          name: ticket,
          type: relationship,
          relatedTable: tickets,
          relationType: many-to-one,
        }
```

## Creating from a template

Name the template beside `fields` when you create a record:

```json
{ "template": "bug_report", "fields": { "title": "Login fails after a password reset" } }
```

The fields you send win over the template's `values`. Then each child is created, pointing at the new record, in the listed order.

Three values are filled at creation: `$currentUser` (a `user` field), `$today` (a `date`, in the operator timezone `SOVRIUM_TIMEZONE`, UTC when unset) and `$now` (a `datetime`).

:::details Who may create from a template

- The template's values are written whatever the creator may write, as a field `default` is. Values she sends are judged by her own permissions.
- She needs `create` on the table and on each child table, and each child must pass its table's row-level create rule.
- An undeclared template, a child table she may not create in, or a child its rule refuses her answers `404`, and nothing is written.
- In a flat body, a key named `template` is a field. Send `template` beside `fields`.

:::

:::details When a create fails

- The record and its children are saved together or not at all. A failing child leaves nothing behind.
- A taken unique value answers `409` when she may read every record holding it, and `404` otherwise.

:::

## The default template

One template per table may be `default: true`. A records API create or a page's create form that names no template uses it, visitors included. Send `"template": null` to create a record without one.

Batch creates, upserts, imports, the seed and automations never apply the default.

## Repeating templates

A template with `repeat` creates a record on its schedule, as the app. The record has no creator, and `$currentUser` writes nothing.

`cron` has five fields with a single-number minute, so it runs at most once an hour. `timezone` is an IANA zone, the operator timezone by default.

:::details Clock changes, restarts and several servers

- A local time the clocks show twice runs at its first occurrence. A skipped time runs at the first minute after the gap.
- A minute missed while the server was stopped is not made up.
- Two servers on one database create each minute's record once.

:::

:::details When the configuration is refused

The error names the table and the template:

- two templates share a name, or more than one is the default;
- a value names a missing or computed field, or one a create would refuse (an undeclared option, `$today` on a non-`date` field);
- a child's `field` is not a many-to-one link of its table pointing at this one;
- more than 100 child records, a cron running more than once an hour, or an unknown time zone.

:::

## Configuration

<!-- sovrium:options RecordTemplateSchema -->
