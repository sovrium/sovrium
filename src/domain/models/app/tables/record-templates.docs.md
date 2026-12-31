# Record Templates

> Give a new record its starting values and its sub-records (a checklist, the tasks of a project), and mark one template as the default.

Use when the person asks: "every new bug report starts in triage with its checklist", "prefill new tickets with me and today's date", "create the standard tasks when I add a project", "a template for new records".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # a user field needs sign-in
tables:
  - name: tickets
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: status, type: single-select, options: [triage, open, closed] }
      - { id: 3, name: reporter, type: user }
      - { id: 4, name: reported_on, type: date }
    templates:
      - name: bug_report
        label: Bug report
        default: true # used by a create that names no template
        values: { status: triage, reporter: $currentUser, reported_on: $today }
        children:
          - {
              table: checks,
              field: ticket,
              records: [{ label: Reproduce }, { label: Write a failing test }],
            }
  - name: checks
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

## Constraints on creating from a template

- Name the template beside `fields`: `{ "template": "bug_report", "fields": { "title": "Login fails after a password reset" } }`. In a flat body, a key named `template` is a field.
- The fields you send win over the template's `values`. Then each child is created, pointing at the new record, in the listed order.
- Three values are filled at creation: `$currentUser` (a `user` field), `$today` (a `date`, in the operator timezone `SOVRIUM_TIMEZONE`, UTC when unset) and `$now` (a `datetime`).
- The record and its children are saved together or not at all. A failing child leaves nothing behind.
- A taken unique value answers `409` when she may read every record holding it, and `404` otherwise.

## Constraints on who may create

- The template's values are written whatever the creator may write, as a field `default` is. Values she sends are judged by her own permissions.
- She needs `create` on the table and on each child table, and each child must pass its table's row-level create rule.
- An undeclared template, a child table she may not create in, or a child its rule refuses her answers `404`, and nothing is written.

## Constraints on the default

- One template per table may be `default: true`. A records API create or a page's create form that names no template uses it, visitors included. Send `"template": null` to create a record without one.
- Batch creates, upserts, imports, the seed and automations never apply the default.
- A template that creates a record on a schedule: **Repeating Record Templates**.

## Constraints on the configuration

The error names the table and the template when:

- two templates share a name, or more than one is the default;
- a value names a missing or computed field, or one a create would refuse (an undeclared option, `$today` on a non-`date` field);
- a child's `field` is not a many-to-one link of its table pointing at this one;
- there are more than 100 child records, a cron running more than once an hour, or an unknown time zone.

## Prove it live

`POST /api/tables/tickets/records` with `{ "fields": { "title": "Login fails" } }` answers a record in `triage` with today's `reported_on`, and `GET /api/tables/checks/records` lists its two checks.

<!-- sovrium:options RecordTemplateSchema -->
