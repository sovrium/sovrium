# Trigger Type: Record

> **Feature Area**: Automations - Record Trigger
> **Schema**: `src/domain/models/app/automations/trigger/record.ts`

## US-AUTOMATIONS-TRIGGERS-RECORD: Record Trigger

**As a** developer,
**I want to** configure record triggers that fire on table CRUD events,
**so that** automations can react to data changes in my application tables.

### Overview

The record trigger monitors a specific table for create, update, and/or delete events. It supports `watchFields` to narrow update triggers to specific field changes, and an optional `condition` (using the standard condition group schema) to filter which records actually trigger the automation. The referenced `table` must exist in the app schema's `tables` array.

### Configuration

```yaml
automations:
  # Fire on any order creation
  - name: new-order-notification
    trigger:
      type: record
      table: orders
      events: [create]

  # Fire only when order status changes to "completed"
  - name: order-completed
    trigger:
      type: record
      table: orders
      events: [update]
      watchFields: [status]
      condition:
        conditions:
          - field: '{{record.status}}'
            operator: equals
            value: completed

  # Fire on any record deletion in contacts
  - name: contact-deleted-audit
    trigger:
      type: record
      table: contacts
      events: [delete]

  # Fire on create or update
  - name: sync-to-external
    trigger:
      type: record
      table: products
      events: [create, update]
      watchFields: [name, price, stock]
```

### Trigger Data Context

When fired, the record trigger provides the following data to downstream actions:

| Property         | Type   | Description                                                                                             |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| `event`          | string | The event that fired (`create`, `update`, `delete`)                                                     |
| `table`          | string | Table name                                                                                              |
| `record`         | object | The full record after the change                                                                        |
| `previousRecord` | object | The record before the change (`update` only; absent on `create`)                                        |
| `changes`        | object | Changed fields with old/new values (update only) — not provided; compare `previousRecord` with `record` |

A field the table keeps for admins alone (`permissions.fields[].read` naming no role below the admin tier) is never part of `record`, `previousRecord` or an
expanded related row, and the trigger `condition` reads the expanded related row as a step does: see
[record-data-permissions.md](record-data-permissions.md) (`US-AUTOMATIONS-TRIGGERS-RECORD-DATA-PERMISSIONS`).

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                      | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-RECORD-001          | Record trigger fires on create/update/delete events                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-002          | Record trigger watchFields limits to specific fields                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-003          | Record trigger table must exist in app.tables                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-004          | Record trigger condition filters events                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-005          | Record-event envelope hydrates `user`-typed fields so `{{trigger.data.record.<userField>.email}}` (and `.name` / `.id`) resolve to the user, and a `record/create` automation can email the row's assignee                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-006          | Record-event envelope hydrates single-level many-to-one `relationship` fields so `{{trigger.data.record.<rel>.<column>}}` resolves the related row's column                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-007          | Record-event envelope hydrates the REVERSE one-to-many collection off a hydrated many-to-one relationship so `{{trigger.data.record.<rel>.<reverseCollection>.<column>}}` resolves the reverse row's column                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-008          | Record-event dispatch provides the same code-action runtime services to a record-triggered code (runTypescript) action, so a record/create automation can run a code step                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-009          | A record created by a form submission starts its record automations with the row as stored (its id, the server's stamps such as its author, and its column defaults), not only the answers the form posted                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-010          | An update run receives the row as it was before the change under `previousRecord` (its id a string, as the records API returns it) next to the row after the change under `record`                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-011          | A create run receives the new row under `record` and nothing under `previousRecord`, so a step reading the previous value gets an empty value rather than a stale row                                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-012          | A step template reading `{{trigger.data.previousRecord.<field>}}` resolves to the field's value before the update, and each later update reads its own previous row                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-013          | A filter step on `{{trigger.data.previousRecord.<field>}}` lets a run go on only for the transition it guards: "notify when the status left draft" fires once, not on every later change                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-014          | A trigger `condition` reading `{{trigger.data.previousRecord.<field>}}` starts a run only for the transition it names: "became paid" starts once, and a later edit of the paid record starts nothing                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-015          | A record written by an action inside a branch path starts the record automations of its table, as a record written by a top-level step does                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-016          | Each record written by an action inside a loop starts the record automations of its table, one run per record                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-017          | A step inside a branch path that writes `{{trigger.data.record.<relationship>}}` into a relationship field links the same related record a top-level step does, instead of failing because the referenced record does not exist                                | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-018          | A step inside a loop that writes `{{trigger.data.record.<relationship>}}` into a relationship field links the related record on every iteration                                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-019          | A create run made by a signed-in person reads the row with its system columns (`id`, `created_at`, `updated_at`, and `created_by` when the table declares one) and the person as `{{trigger.user.id}}` and `{{trigger.user.role}}`                             | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-020          | A create run started by a write no person made, such as an automation's own step, names the system as `trigger.user` (`id` and `role` both `system`), as the row's `created_by` does                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-021          | An update run made by a signed-in person names the person and her role as `{{trigger.user.id}}` and `{{trigger.user.role}}`                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-022          | A delete run made by a signed-in person names the person and her role as `{{trigger.user.id}}` and `{{trigger.user.role}}`                                                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-023          | A restore run made by a signed-in person names the person and her role as `{{trigger.user.id}}` and `{{trigger.user.role}}`                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-024          | Each run of a batch update made by a signed-in person names the person and her role as `{{trigger.user.id}}` and `{{trigger.user.role}}`                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-025          | A create through the records API answers `201` within seconds while the record automation it started runs for twenty seconds: the row is readable at once, and the run completes afterwards                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-026          | An update and a delete through the records API each answer before the record automation they started has finished, and both runs complete afterwards                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-2 | A claim filed through a form is noted with its filer by the claims automation                                                                                                                                                                                  | [ ]    |
| APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-3 | An invoice moving from draft to sent to paid hands each automation run the row before and after its change                                                                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-4 | Conversations a branch path and a loop open are each linked by the record automation                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-027          | A create run made by a signed-in person reads her email and name on `trigger.user` beside her id and role, and a write no person made reads `system` with no email and no name                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-028          | Each run of a batch create made by a signed-in person reads the same email and name on `trigger.user`, row after row                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-029          | A create run reads the many-to-many links the record was created with as a list of string ids, as the records API answers them: `{{trigger.data.record.<field>}}` renders the ids joined by commas                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-030          | An update run reads the record's many-to-many links as they stand after the change, both when the update leaves the field out of its body and when it sets new links                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-031          | An update run reads `previousRecord` with the many-to-many links as they stood before the change, beside `record` with the links after it                                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-5 | A records-API create, update and delete answer before their slow record automation finishes, and every run completes in the background                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-032          | `{{trigger.user.language}}` and the `language` of a hydrated `user` field (`{{trigger.data.record.owner.language}}`) read the account's saved language as `get-session` reads it (a saved `fr` reads `fr-FR`), and render empty for an account that saved none | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-033          | A record trigger on the enter event of a view runs once when a write brings a record into the view, a created record already matching included, and not for a write that keeps it inside or takes it out                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-034          | Validate refuses an enter trigger naming a view its table does not declare, and one whose view filters on the current user, naming the trigger and the view                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-035          | A batch update runs the enter trigger once for each record it brings into the view and not for a record already inside                                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-036          | A record whose text matches a view's contains filter only when case is ignored enters the view, as the view itself lists it, and starts the enter trigger                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-037          | Validate refuses an enter trigger whose view filters on a lookup, a rollup or a count field, naming the trigger, the view and the field                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-038          | An enter trigger on a view filtered on a relative date (`$today`, `$now-1h`) reads the date at the write: a record written into the view enters it and starts a run, a record written outside it does not                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-039          | A batch create of 100 records into a table no automation watches costs the automations at most one database read in all, not one per record                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-040          | A batch create of 100 records into a table an automation watches starts one run per record and reads the operational pauses once for the batch, not once per record                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-041          | Runs of different records and different writes work at the same time, while one write's automations still run in the order they are declared and one record's writes start their automations in the order they were made                                       | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-042          | Twenty writes starting forty runs look up each automation's definition once, not once per run, beyond the database's own check that each run names an automation that exists                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-043          | A run's own bookkeeping costs at most 4 database statements (its visible start, its end, its steps, the records it touched), and a run its first step stops (ended `skipped`) costs less                                                                       | ⏳     |

### The language of the people a run reads (`-032`, DEC-1369)

An email step can be sent in its recipient's language (`props.locale`). `trigger.user` and every hydrated single `user` field carry `language`: the account's saved preference read exactly as `get-session` reads it, the declared locale of the language it names (`fr` saved reads `fr-FR`), or the saved value as written when it names no language the app declares. An account that saved none has no `language` at all, so the reference renders empty and `props.locale` falls back to the app's default language. The system, which writes without a person, has none either. The same `language` reaches a hydrated `user` field read through `record/list` and `record/read` (`APP-AUTOMATION-ACTION-RECORD-LIST-027`).

### `user`-typed record fields are hydrated in the trigger envelope

The canonical "notify the assignee" pattern is a `record/create` automation that emails the user stored in a `user`-typed field of the new row:

```yaml
automations:
  - name: notify-assignee-on-create
    trigger:
      type: record
      table: tasks
      events: [create]
    actions:
      - name: emailAssignee
        type: email
        operator: send
        props:
          to: '{{trigger.data.record.assignee.email}}'
          subject: 'You were assigned: {{trigger.data.record.title}}'
          body: '<p>A task has been assigned to you.</p>'
```

A `user`-typed field stores the user's TEXT id (FK → `auth.user`).

A record-event trigger envelope HYDRATES every `user`-typed field of the triggering record so that
`{{trigger.data.record.<userField>.email}}`, `.name`, and `.id` resolve to the referenced user's
email / display name / id. Scope is limited to USER fields (this is NOT full relationship/link
hydration). The contract covers the single-user case (`allowMultiple: false`). The hydration runs
when the envelope is built, in `trigger-record-event.ts`.

### Many-to-one `relationship` record fields are hydrated one level

An automation reads a related row's columns off the triggering record — e.g. a deployment automation that reads `{{trigger.data.record.app.slug}}` where `app` is a many-to-one
`relationship` field:

```yaml
automations:
  - name: copy-app-slug-on-create
    trigger:
      type: record
      table: deployments
      events: [create]
    actions:
      - name: writeResolvedSlug
        type: record
        operator: update
        props:
          table: deployments
          data:
            resolved_slug: '{{trigger.data.record.app.slug}}'
          filter:
            conditions:
              - field: id
                operator: equals
                value: '{{trigger.data.record.id}}'
```

A `relationship` field stores the related row's id (FK). A record-event trigger envelope HYDRATES
every single-level many-to-one (`allowMultiple: false`) `relationship` field of the triggering
record so that `{{trigger.data.record.<rel>.<column>}}` resolves to the related row's column. The
hydrated shape is the related row's column map (its id + scalar columns) — **single-level only, NOT
recursive/deep** (a related-of-related field is not re-hydrated). Multi-relationship
(`allowMultiple: true`) fields stay as the raw id list. `hydrateRelationshipFields`
(`trigger-record-event.ts`) resolves each declared single many-to-one field's FK id to the related
row via the data-source repository, beside `hydrateUserFields`.

### The reverse one-to-many collection off a hydrated relationship is hydrated one level deeper

A `forward-app-logs` automation forwards a captured `app_logs` line to the app's configured third-party sink. The captured
row belongs to an `apps` row (`app_logs.app`, many-to-one), and the destination
sink lives on a `log_drains` row whose `app` FK points back to the same `apps` row
— i.e. the reverse one-to-many collection `apps.log_drains`. The `http` POST
action templates the destination as a TWO-HOP chain:

```yaml
automations:
  - name: forward-app-logs
    trigger:
      type: record
      table: app_logs
      events: [create]
    actions:
      - name: forwardToSink
        type: http
        operator: post
        props:
          # hop 1: app_logs.app (many-to-one) → apps row
          # hop 2: apps.log_drains (one-to-many reverse) → log_drains rows
          url: '{{trigger.data.record.app.log_drains.sink_url}}'
          body:
            level: '{{trigger.data.record.level}}'
            message: '{{trigger.data.record.message}}'
```

The first hop resolves `trigger.data.record.app` to the related `apps` row's column map. When the
envelope hydrates a many-to-one `relationship` field of the triggering record into the related row's
column map, that column map is EXTENDED with the related row's REVERSE one-to-many collection(s) —
every `relationship` field on the related table whose `relationType` is `one-to-many` (the
reciprocal back-link, declared with `reciprocalField` pointing at the FK). Each such collection
hydrates to the FIRST reverse row that references the hydrated parent (a plain `{ id, ...scalar
columns }` map, or `{}` when no reverse row exists), fetched via the data-source repository keyed on
the reverse FK = the parent id.

**Template-substitution semantics for the reverse collection**:

1. `{{...record.<rel>.<reverseCollection>.<column>}}` — resolves to the FIRST reverse row's
   `<column>` value (the one configured drain). This mirrors the single-value collapse in
   `formatValue` (a path that lands on a hydrated row formats as that row's scalar leaf). When no
   reverse row exists, the path resolves to the empty string (the `http` action then sees no URL and
   is a no-op, never an error).
2. The hydrated value is deliberately a PLAIN OBJECT, not a list: the trigger envelope is persisted
   to `system.automation_runs.trigger_data` as JSON and re-resolved on replay
   (APP-AUTOMATION-RETRY-013), so every hydrated shape must survive a JSON round-trip. A list form
   (`{{...<reverseCollection>}}` terminating on the collection) is NOT provided.

**Scope:**

- Hydration goes exactly ONE level deeper: the reverse collection ON the hydrated relationship. It
  is NOT applied recursively to the reverse rows' own relationships, and NOT applied to top-level
  reverse collections of the triggering record itself (only to the reverse collection of a hydrated
  many-to-one parent).
- Per-row fan-out / iteration over the collection (running the action once per reverse row) is NOT
  part of it: the first-row collapse rule above forwards to the single configured sink.
- The reverse-row column map carries only the row's own scalar columns + `id` (the same shape as the
  first hop), so `.sink_url`, `.sink_type`, `.enabled` all resolve, while the reverse row's own
  relationship FKs stay raw.

The many-to-one direction and the one-to-many reverse direction are the two halves of the same bidirectional link declared via `reciprocalField`.

### A form submission hands its automations the stored row (`-009`)

Whatever creates the record, its record automations receive the row as stored (DEC-198), its `created-by` stamp and its defaults included. The form submission path that dispatches the record event (`src/application/use-cases/forms/`) passes the inserted row the write returned, as the records API does.

### A write starts record automations wherever the step sits (`-015`, `-016`)

A record written by an automation starts the record automations watching its table whatever the depth of the step that wrote it — top level, path, loop, code step (the code action's `-009`, `-010`) — under the same depth limit as a top-level write (see the infinite-loop safety story's `-012`).

### Who made the write (`-019`, `-020`)

A record automation reads who wrote the row, and the row's own system columns:

- `trigger.data.record` is the row as stored, system columns included: `id`, `created_at`, `updated_at`, and the table's `created-by` / `updated-by` columns, whichever road wrote the row (records API, form, automation step).
- `trigger.user` is `{ id, role }` of the person whose write started the run — the same shape a webhook with `auth: { type: session }` hands its run — and `{ id: system, role: system }` when no person made the write (an automation's own step). The row's `created_by` stores `system` for that write; the trigger says the same thing. A record trigger's `trigger.user` is a top-level key: the record cannot shadow it (DEC-347).

### Who made the change, on every event (`-021` to `-024`)

Every write road carries the acting person `{ id, role }` to the record automations it starts, on every event, single-row and batch alike (DEC-406); a write no person made names the system (`-020`), and a signed-out visitor's write has no `trigger.user`.

### The person by email and name (`-027`)

`trigger.user` is `{ id, role, email, name }` on every trigger that knows an authenticated person — a record trigger, a form trigger and a webhook that identifies its caller — read from the person's account when the run starts (DEC-577), so a notification can address her. A write no person made has `id` and `role` at `system`, no `email` and no `name`.

### One account read per batch (`-028`)

The record automations a write road starts in the background read the acting person's email and name **at most once per write**, and only when an automation actually matches — a batch that starts no run reads nothing (DEC-586). `-028` holds the behaviour a person sees: every run of the batch still names her whole. The read count itself is not observable from outside the server (the reads happen after the write has answered), so it is pinned by a unit test beside `record-event-background.ts` that counts the account repository's calls for a batch of rows by one person (one call) and for a batch that matches no automation (no call).

### Many-to-many links in the trigger data (`-029` to `-031`)

`record` carries every many-to-many field as the list of linked ids, as strings, exactly as `GET /api/tables/:table/records/:id` and a `record/read` step answer it, read after the write so an update sees the links it set. The linked rows themselves are not expanded (ids only), and a many-to-many field only admins may read stays out of the trigger data like any other admin-only field (see `record-data-permissions.md`, `-008`). On an update, `previousRecord` carries the links as they stood before the change (`-031`).

### A write does not wait for its automations (`-025`, `-026`)

Every single-record write — the records API's create, update, delete and restore, a hosted form and its edit link, the MCP record tools, the AI chat — answers once the row is committed, and the record automations it starts run in the background (DEC-515), tracked so a stopping server finishes them or records them as stopped. When the write answers, the row is readable; nothing is promised about its runs, which may not be listed yet: a caller that needs their outcome polls the run history. A record written by an automation step and a batch write work the same way.

### What the automations of a batch cost (`-039`, `-040`)

A batch create costs the same few statements whatever its size, but its record automations are dispatched after the answer, one record event after another. A batch's record events read the pauses at most once for the whole batch, and not at all when nothing watches the table; on a watched table each record still starts its own run. These are the start bars of the performance promise (a run started within 1 s for one row, 5 s for 100, 60 s for 10,000): a dispatch that reads per record spends that time before the first run. While one write's automations run one after another, the one-row bar applies to the first run of the write; each later run of it is counted from the end of the one before.

The reads happen after the write has answered, so the request's statement count cannot see them. On PostgreSQL the database counts every read of a table, whoever makes it, so the specs read those counts for the pause table once they have held still. SQLite keeps no such count, so the specs read it on PostgreSQL only.

### Runs that overlap, and the order kept (`-041`)

A write's record automations are dispatched after its answer. The runs of different records, and of different writes, work at the same time, within each automation's `concurrency.limit`. Two orders are kept, because configurations rely on them: the automations one write starts run in the order they are declared, each starting once the one before has ended, so a later automation reads what an earlier one wrote; and the writes of one record start their automations in the order they were made, so an update's runs never begin before the runs of the create before it have ended.

The spec reads the order from a log the runs write themselves (its ids, never a clock).

### What a run's bookkeeping costs (`-042`, `-043`)

A run pays for its own record keeping: its row, its steps, its end. The bound is at most 4 statements of bookkeeping per run, less for a skipped run than for a run that goes to its end, and each definition looked up once rather than once per run. The database's own foreign-key check that a run names an existing automation is one read per run and stays.

The bound is 4 because (DEC-1777) a completed run keeps four things, each in its own table or row write, and SQLite cannot write two tables in one statement. Its visible start (a `running` row, so a run cut short by a crash is seen and reaped), its end, the steps it ran, and the records it touched (the index GDPR erasure reads to find every run that holds a person's data). Carrying the trigger record's reference on the run row would change every erasure reader for one statement; dropping the start row would lose the reaping of interrupted runs. A skipped run is to cost less: a run whose first step is a pure filter (no effect, no read) that stops it is judged before it is admitted and written once, already ended, with that step's row (the reason it stopped) and its records, in one transaction. `-043` holds for a completed run; its skipped half is pending.

### A record entering a view (`-033` to `-035`)

An automation can start when a record enters a view: once for each record that comes to match the view's filter, without writing that filter twice. `events: [enter]` with `view` watches the view's own filter (DEC-1447):

```yaml
trigger:
  type: record
  table: orders
  events: [enter]
  view: approved-orders
```

- **Entering** is judged on each write, from the view's filter as it reads the stored row: a record created matching it enters; a record updated or restored so that it matches, when it did not before, enters. Staying inside, leaving and being deleted start nothing. Leaving and coming back enters again.
- **Judged as the view reads** (`-036`, DEC-1452 point 8): every operator agrees with the view's own listing. `contains`, `startsWith`, `endsWith` and `notContains` ignore case; `equals` on a date compares the day an instant falls on; `isEmpty` and `isNotEmpty` read an empty list as empty. _Unit contract_: one parity table over the whole view filter vocabulary, each row judged by the in-memory evaluator (`record-view-entry-service.ts`) and by the view's SQL on both dialects, holding the same verdict.
- **Stored fields only** (`-037`, DEC-1452 point 9): a view filtering on a lookup, a rollup or a count field cannot be watched, since those fields are computed when a reader reads and a written row does not hold them; `validate` and the boot refuse it, naming the trigger, the view and the field.
- **Writes only** (`-038`). A filter on a relative date ("due this week") is judged when the record is written, against the clock of that write, exactly as the view would list the record at that instant; never as time passes, which the manual says. The in-memory evaluator in `src/domain/models/app/automations/record-view-entry-service.ts`, fed from `src/application/use-cases/automations/record-trigger-filters.ts`, resolves the tokens with the same grammar as `viewFiltersForReader`.
- **The view, not its readers.** The view's filter is judged as the system, without row rules or field permissions; a view whose filter compares a field with `$currentUser` has no single meaning for an automation and is refused by `validate`, as is a view the table does not declare, both naming the view.
- **A batch** is judged record by record: one run for each record it brings in.
- `enter` may sit beside the other events (`[create, enter]`); `view` without `enter`, and `enter` without `view`, are refused.
- Everything else is a record trigger's: `trigger.data.record` and `previousRecord`, who wrote (`trigger.user`), the record-event depth limit, `condition` and `watchFields` applying on top.

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/record.ts`
- **Index**: `src/domain/models/app/automations/trigger/index.ts`
- **Envelope hydration**: `src/application/use-cases/automations/trigger-record-event.ts` —
  `hydrateUserFields` resolves `user` fields; `hydrateRelationshipFields` resolves single
  many-to-one `relationship` fields to the related row's column map (fetch via the data-source /
  record repository, keyed on the FK id)
- **Reverse collection**: same file — the related row's column map is augmented with the related table's `one-to-many` reciprocal collections, one level deep
- **Relationship field schema**:
  `src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts`
  (`relatedTable`, `relationType`, `reciprocalField`, `allowMultiple`)
- **Template substitution (first-row collapse, empty collection)**:
  `src/application/use-cases/automations/resolve-trigger-data.ts` (`formatValue` / `lookupPath`)
- **E2E Specs**: `specs/automations/triggers/record.spec.ts` (many-to-one hydration:
  APP-AUTOMATION-TRIGGER-RECORD-006; reverse collection: APP-AUTOMATION-TRIGGER-RECORD-007)
