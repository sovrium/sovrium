# Record Templates

> **Feature Area**: Tables — Record Templates
> **Schema**: `src/domain/models/app/tables/templates/record-template.ts`
> **API Routes**: `POST /api/tables/:tableId/records` with `{ template, fields }`; the scheduler's run on demand is described under Behaviour

---

## US-TABLES-RECORD-TEMPLATES: Start a Record From a Template

**As a** developer whose users create the same kind of record again and again (a bug report with its checklist, a project with its kick-off tasks, a weekly review),
**I want to** declare named templates on a table: starting values, child records, a default, and a schedule for the ones that repeat,
**so that** a new record starts complete, its sub-records come with it, and a recurring record appears on its own.

### Why the neighbouring mechanisms are not templates

| Existing mechanism                    | Why it does not make a template                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| A field `default`                     | One value per field for every record; it cannot differ by kind of record, and it creates nothing else. |
| A record-created automation           | Can create child records, but after the fact, outside the create's write, and for every record alike.  |
| A scheduled automation creating a row | Works for a repeating record, but every app re-implements the values the template already declares.    |

### Comparable products

| Product      | Templates                                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| **Airtable** | Record templates: prefilled fields and linked records created from the template, picked from the "+" menu or applied by automation.   |
| **Notion**   | Database templates: a page with prefilled properties and content, a default template per view, and repeating templates on a schedule. |
| **Baserow**  | No record templates; row defaults per field only.                                                                                     |

### Configuration

```yaml
tables:
  - id: 1
    name: tickets
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: status, type: single-select, options: [triage, open, closed] }
      - { id: 3, name: priority, type: single-select, options: [low, high] }
      - { id: 4, name: reporter, type: user }
      - { id: 5, name: reported_on, type: date }
    templates:
      - name: bug_report
        label: Bug report
        default: true
        values: { status: triage, priority: high, reporter: $currentUser, reported_on: $today }
        children:
          - table: checks
            field: ticket
            records:
              - { label: Reproduce }
              - { label: Write a failing test }
      - name: weekly_review
        values: { title: Weekly review, status: open }
        repeat: { cron: '0 9 * * 1', timezone: Europe/Paris }
```

### Behaviour

A create names a template beside its fields: `{ template: "bug_report", fields: { title: "Login fails" } }`. The record starts from the template's values, the request's fields win where both set a field, and each child record is created linked to the new record, in the order declared. The record and its children are stored together or not at all, and the automations, webhooks and realtime notices of each start once they are stored.

Template values are the app author's: they are written whatever the creator may write, as a field default is, while the creator's own fields are judged by her permissions. `$currentUser`, `$today` and `$now` are replaced when the record is created.

The creator needs the table's create permission and that of each child table, and each child record must pass its table's row-level create rule as her own create would; an unknown template, a child table she may not create in and a child record a row rule refuses are each answered as a missing one, `404`, and nothing is stored. A child whose unique value is already held is answered as the record's own clash is: `409` when she may read the record holding it, `404` otherwise. A default template applies to a create through the records API or a page form that names none; `template: null` creates without it, and batch create, upsert, import, seeds and automations never apply it. A repeating template creates its record on its cron, as the app, once per scheduled local minute even with two instances running: a local time that occurs twice when the clocks go back runs once, and a local time skipped when they go forward runs at the first minute after the gap. The scheduler's internal templates-due route runs one minute on demand for a test, gated by the internal scheduler token like the retention sweep.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                    | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORD-TEMPLATES-001        | A create naming a template starts from the template's values, and the fields the create sends win over them                                                                  | ✅     |
| API-TABLES-RECORD-TEMPLATES-002        | A template creates its child records with the record, each linked to it, in the order declared                                                                               | ✅     |
| API-TABLES-RECORD-TEMPLATES-003        | A template value is written on a field the creator may not write, while a value she sends for that field is refused                                                          | ✅     |
| API-TABLES-RECORD-TEMPLATES-004        | An unknown template, and a template whose child table the creator may not create in, are each answered as a missing record and store nothing                                 | ✅     |
| API-TABLES-RECORD-TEMPLATES-005        | A child record that fails leaves neither the record nor any child behind                                                                                                     | ✅     |
| API-TABLES-RECORD-TEMPLATES-006        | The default template fills a create that names none, a create naming no template with null starts empty, and a batch create never takes the default                          | ✅     |
| API-TABLES-RECORD-TEMPLATES-007        | The creator and today's date are written where the template names the current user and today                                                                                 | ✅     |
| API-TABLES-RECORD-TEMPLATES-008        | Two templates of one name, two defaults, a value for an unknown field and a child link that does not point at the table are each refused, naming the template                | ✅     |
| API-TABLES-RECORD-TEMPLATES-009        | A repeating template creates one record at the minute its cron names, none at another minute, and never two for the same minute                                              | ✅     |
| API-TABLES-RECORD-TEMPLATES-010        | A template's child record the child table's row rule would refuse to the creator is answered as a missing record, and nothing is stored                                      | ✅     |
| API-TABLES-RECORD-TEMPLATES-011        | A template's child record whose unique value a record the creator may not read already holds is answered as a missing record, and as a conflict to a creator who may read it | ✅     |
| API-TABLES-RECORD-TEMPLATES-REGRESSION | A team files bug reports from a template with their checklist, and a weekly review appears on its own                                                                        | ✅     |

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` DEC-1516
- **Schema**: `src/domain/models/app/tables/templates/record-template.ts` (`RecordTemplatesSchema`), wired as `templates` in `src/domain/models/app/tables/table.ts`; the config refusals are in `record-template-validation.ts`, beside it
- **Wire**: `template` on `createRecordRequestSchema` (`src/domain/models/api/tables/records.ts`); the run on demand in `src/domain/models/api/tables/record-templates.ts`
- **One write**: the `RecordWriteUnit` port and `afterCommit` of the forms batch
- **Scheduler gate precedent**: `src/presentation/api/tables/table-retention-routes.ts` (`isInternalSchedulerRequest`)
- **E2E Spec**: `specs/tables/record-templates.spec.ts`

---

## Coverage Summary

| User Story                 | Title                          | Spec Count            | Status   |
| -------------------------- | ------------------------------ | --------------------- | -------- |
| US-TABLES-RECORD-TEMPLATES | Start a Record From a Template | 11                    | Complete |
| **Total**                  |                                | **11 + 1 regression** |          |
