# Record Trigger: Which Fields the Trigger Data Carries

> **Feature Area**: Automations - Record Trigger - Trigger Data and Field Permissions
> **Schema**: `src/domain/models/app/automations/trigger/record.ts`, `src/domain/models/app/tables/permissions.ts`

## US-AUTOMATIONS-TRIGGERS-RECORD-DATA-PERMISSIONS: A record trigger never hands its run a field only admins may read

**As a** developer,
**I want to** have the row a record trigger hands its run — and the related rows it expands — leave out every field my table keeps for admins alone,
**so that** a secret I protected with a field permission is not copied into every step, the run history and the stored run of each automation that watches the table.

### Overview

A record trigger hands its run the row that changed at `{{trigger.data.record}}`, the row before an update at `{{trigger.data.previousRecord}}`, and expands two kinds of
reference inside them: a single many-to-one `relationship` field holds the related row (`{{trigger.data.record.app_ref.name}}`), and that related row holds the first
row of each of its one-to-many collections (`{{trigger.data.record.app_ref.drains.endpoint}}`).

The engine stores that data in the run's `trigger_data` and in each step's recorded input, where it stays for as long as run history is kept, and hands it to every
step, which may forward it in an email, an HTTP call or a record of another table. So a run is handed every row **without its admin-only fields**:

| Row in the trigger data                                      | What the run is handed                               |
| ------------------------------------------------------------ | ---------------------------------------------------- |
| `record` — the row that changed                              | without its admin-only fields                        |
| `previousRecord` — the row before an update                  | without its admin-only fields                        |
| `record.<relationship>` — the expanded related row           | without the related table's admin-only fields        |
| `record.<relationship>.<collection>` — its first reverse row | without the child table's admin-only fields          |
| what the trigger's own `condition` reads                     | the same expanded rows, before the permission filter |

**An admin-only field** is one whose entry in the table's `permissions.fields` declares a `read`
list naming no role below the admin tier — every entry is the built-in `admin` or a role equivalent
to the app's top role, and no entry is a `group:` reference. `read: []` is admin-only too. A field
with no `read` entry, a field readable by `authenticated` or by everyone, and a field readable by
any non-admin role or group is **not** admin-only and reaches the trigger data. System columns
(`id`, the timestamps, the authorship columns) always do.

**Whoever made the write.** The rule does not depend on who made the change: an admin's write hands its run the same fields as a member's. A record-triggered run is
not read by the person who wrote the row — it is read by admins, by an approver its request names, and by every step and every destination a step writes to — so the
writer's own read rights are the wrong audience to filter for, and two writes of the same row by two roles must not give the same automation two different inputs.

**What the trigger `condition` reads.** A condition decides whether a run starts; it publishes
nothing and is never stored. It reads the related row a step reads —
`{{trigger.data.record.app_ref.tier}}` is the app's tier — and a condition naming the relationship
field itself (`field: app_ref`) compares the id it stores. Like `watchFields`, a condition may name
an admin-only field of the table: it is evaluated on the rows before the permission filter.

**A checkbox reads `true` or `false`.** An expanded related row is read the way the records API reads it, on both engines, so a `filter` step on `{{trigger.data.record.app_ref.demo}}` tests one value.

An automation that needs an admin-only value — to write a release environment, to sign a request — reads it with a `record/read` step, where the author names the
field on purpose and the step's own output is what the run records.

### Configuration

```yaml
tables:
  - name: apps
    permissions:
      read: authenticated
      fields:
        - { field: auth_secret, read: [admin], write: [admin] } # admin-only: never in trigger data
        - { field: region, read: [admin, member], write: [admin] } # readable by members: kept
    fields:
      - { name: name, type: single-line-text }
      - { name: region, type: single-line-text }
      - { name: demo, type: checkbox }
      - { name: auth_secret, type: single-line-text }
  - name: issues
    fields:
      - { name: title, type: single-line-text }
      - { name: app_ref, type: relationship, relatedTable: apps, relationType: many-to-one }

automations:
  - name: page-production
    trigger:
      type: record
      table: issues
      events: [create]
      # Reads the related app, as a step does.
      condition:
        {
          conditions:
            [{ field: '{{trigger.data.record.app_ref.demo}}', operator: equals, value: 'false' }],
        }
    actions:
      - name: page
        type: email
        operator: send
        props:
          to: oncall@example.com
          subject: 'Issue in {{trigger.data.record.app_ref.name}} ({{trigger.data.record.app_ref.region}})'
          # {{trigger.data.record.app_ref.auth_secret}} would read as an empty value.
          body: '{{trigger.data.record.title}}'
```

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                                                                                                                                                                                   | Status |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-001        | An admin-only field of the triggering row never reaches the trigger data or the stored run, even when an admin made the write                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-002        | An admin-only field of the expanded related row and of its reverse row never reaches the trigger data or the stored run                                                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-003        | A field the table opens to members still reaches the trigger data, on the triggering row and on the expanded related row                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-004        | The row before an update carries no admin-only field either, of its own or of its expanded related row                                                                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-005        | A trigger condition reads a column of the expanded related row as a step does                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-006        | A checkbox of the expanded related row reads true or false in a condition and in a step, on SQLite and on PostgreSQL                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-007        | A trigger condition naming the relationship field itself still compares the id it stores                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-008        | A many-to-many field only admins may read never reaches the trigger data or the stored run, while a many-to-many field the table opens to members reaches it as its list of linked ids                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-009        | A record trigger's run data leaves out a field the table declares under an engine column name with a read rule naming admins only, as it leaves out any field kept for admins alone; an engine column the table does not declare is still handed to the run | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-DATA-PERMISSIONS-REGRESSION | A record trigger hands its run every field but the admin-only ones, and its condition reads what its steps read                                                                                                                                             | ✅     |

`-003` and `-007` are controls: `-003` proves that the admin-only fields are left out and nothing else, and `-007` proves that expanding
the related row before the condition runs does not change what a condition naming the relationship field compares.

### Implementation Notes

Decided in DEC-465 (`-006` on both engines in one test) and DEC-1512 point 3 (`-009`). A declared
engine-named field is judged by its own rule here as on every read (DEC-1501): kept for admins
alone, it leaves the run's data, with the author the engine derives from the same column; an
undeclared engine column stays. The behaviour is engine-only; no schema option is added. The
predicate is `isFieldAdminOnly` / `withoutAdminOnlyFields` in `field-read-filter-service.ts`; the
filter is `withoutAdminOnlyTriggerFields`
(`src/application/use-cases/automations/record-trigger-data-permissions.ts`), applied once per event
after the condition; the relationship declarations it walks live in `record-trigger-relations.ts`.

1. **One filter, applied once per event, before dispatch** — in `buildRecordTriggerData`
   (`src/application/use-cases/automations/trigger-record-event.ts`): after the user and
   relationship hydration, every admin-only field is dropped from `record`, from `previousRecord`,
   from each hydrated related row (with the RELATED table's rules) and from each reverse collection
   row (with the CHILD table's rules). The predicate is pure and sits beside
   `isFieldReadableByCaller` in `src/domain/models/app/tables/field-read-filter-service.ts`: a
   declared `permissions.fields[].read` list every entry of which is admin-equivalent
   (`isAdminEquivalent`) and none of which is a `group:` reference. The hydrated related row keeps
   its `withHydratedId` prototype, so the filter rebuilds it with `withHydratedId(filtered, id)`
   rather than spreading it.
2. **Read the related rows as the records API reads them** — the related row (`fetchSingleRecord`) and the reverse rows (`fetchRecords`) go through the same transform as the triggering row (`serializeDriverRow` / `transformRecord`), so a checkbox is a boolean on SQLite.
3. **Condition after hydration** — `triggerRecordEventAutomations` matches table, event and
   `watchFields` first and returns when nothing matches (no hydration cost for an unwatched table);
   otherwise it hydrates, evaluates each candidate's `condition` on the hydrated rows **before** the
   permission filter, then filters and dispatches. `resolveLhs` (`record-trigger-filters.ts`) falls
   back to `record[field]` for a bare field name: for a hydrated value it compares
   `hydratedFieldIdOf(value)`, so `field: app_ref, equals: '1'` matches (`-007`).

A `lookup` field that copies a column of another table carries its own permission on its own table.

### Implementation References

- **Trigger data**: `src/application/use-cases/automations/trigger-record-event.ts` (`buildRecordTriggerData`, `hydrateRelationshipFields`, `hydrateReverseCollections`)
- **Condition**: `src/application/use-cases/automations/record-trigger-filters.ts` (`findMatchingRecordAutomations`, `resolveLhs`)
- **Field read rules**: `src/domain/models/app/tables/field-read-filter-service.ts` (`isFieldReadableByCaller`)
- **Run row**: `src/application/use-cases/automations/run/run-persistence.ts`
- **E2E Spec**: `specs/automations/triggers/record-data-permissions.spec.ts`
