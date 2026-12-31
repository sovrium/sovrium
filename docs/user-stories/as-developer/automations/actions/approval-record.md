# Action Pattern: An Approval Raised on a Record

> **Feature Area**: Automations - Approval requested on a whole record, from a page
> **Schema**: `src/domain/models/app/automations/actions/approval/request.ts` (`props.record`, `props.tables`)
> **E2E Specs**: `specs/automations/actions/approval-record.spec.ts`
> **API Routes**: `GET /api/tables/:tableId/records/:recordId/approvals`, `GET /api/tables/:tableId/approvals`

## US-AUTOMATIONS-ACTIONS-APPROVAL-RECORD: Approval Raised on a Record

**As a** developer whose app keeps documents as records (contracts, quotes, policies),
**I want to** raise an approval on one record from a button on it, freeze the record while it is reviewed, and show who approved it,
**so that** a reviewer approves the document as it stands, nobody changes it under her, and anyone reading the record sees where its review stands.

### Overview

Google Drive lets a person request an approval on a file, optionally lock the file during the review, and shows the approval's status and each approver's answer on the file (Google Drive help, "Get approvals on files in Google Drive", and the Drive API guide "Manage approvals"). In Sovrium an approval is a step of an automation. `props.record` attaches it to one record (DEC-1464):

- **From a page**: a record button (`action: automation`) on the record starts a manual automation whose approval step names the record with `{{trigger.data.input.recordId}}`. The id is rendered once, when the request is raised. A record that does not exist, or that the run may not read (judged for the account the run acts as), fails the step before any approver is told.
- **Listed on the record**: `GET /api/tables/{table}/records/{id}/approvals` lists the requests raised on it, newest first, with their status, whether they lock the record, the message, when they were raised and decided, and the display name of the approver whose answer decided them. It answers whoever may read the record, and `404` to anyone else.
- **`lock: true` freezes the record** while the request waits: an update and a deletion are refused with `409` and the reason, on every road (the records API, a form editing it, a record step of any automation, a code step's `context.actions`, an agent tool, the MCP tools), for every account, admins included. The lock ends when the request is approved, rejected, expires or its run is cancelled; the run that raised it may then write the record. A record already locked by a waiting request refuses a second locking request: the step fails saying so.
- **One road to undo a stuck lock**: cancelling the run that raised the request, as an operator cancels any waiting run.
- **Only the tables a locking request names carry the lock** (DEC-1470). The lock is put in place at every start of the app from the automations, whether the tables changed or not, and removed from a table no locking request names any more. Validate refuses `lock: true` with a table written as a template, and from any trigger outside the list a locking request may be raised by (DEC-1518 A1, below): such a request could let someone who is not signed in freeze a record.
- **What the lock never refuses**: the engine keeping values up to date (a start that adds a computed field fills it on a frozen record too, an AI field writes back its answer), and an account erasure, which closes the waiting requests on the records it removes and never fails because one is frozen.
- **Links are writes** (DEC-1518 A1): linking or unlinking a frozen record is refused with `409`, whichever record's field the change is made on, since a link changes what both records show.
- **The lock names the record as the table stores it**: an id template spelling `05` for record `5` locks and lists record `5`.

### Whole tables (DEC-1518)

A Drive approval freezes a whole file, and a spreadsheet is several sheets, each a table here. `props.tables` attaches the request to whole tables instead of one record:

- **Named literally, at most 20**: `tables.names` lists tables of the app by name. Validate refuses a name that is not a table of the app, a name written as a template, a table named twice, and a step giving both `record` and `tables`; `start` refuses the same config with the same sentence.
- **Listed on each table**: `GET /api/tables/{table}/approvals` lists the requests raised on that table, newest first, with every table each request names, its status, whether it locks, the message, when it was raised and decided, and the display name of the approver whose answer decided it. It answers whoever may read the table, and `404` to anyone else.
- **`lock: true` freezes every record of them** while the request waits: a new record, a change and a deletion are refused with `409` and the reason, on every road and for every account, admins included, exactly as a frozen record refuses them. The engine's own writes (computed values, an AI field's answer, an account erasure) are not refused, and the request keeps waiting through them.
- **One waiting freeze per table**: a locking request naming a table a waiting locking table request already freezes fails its step saying the table is awaiting approval; a record frozen on its own inside such a table does not prevent it.
- **Who may raise it**: the run's account must be able to read every table named, or the step fails, naming the table, before any approver is told.
- **What may start a locking request** (DEC-1518 A1, for `tables.lock` and `record.lock` alike): a manual trigger or a record button, a schedule, a webhook with `auth`, a record or comment event on a table nobody signed out can write, or a call from an automation itself started that way. Validate refuses every other trigger (sign-up and the other account events, any form, a signature, an automation failure, a webhook without `auth`), naming the step and the trigger, since someone who is not signed in could start it and freeze the tables. A request without `lock` is accepted from any trigger.
- **Links and forms**: linking or unlinking a record of a frozen table is refused like any other write, from either record; a form writing to a frozen table is answered `409` with the approval-lock sentence, its respondent reads that the form cannot be sent while it is reviewed, and nothing is stored.
- **What passes a freeze, and what it refuses**: computed values, an AI field's answer, migrations at start, an account erasure, `sovrium seed --mode replace` and the retention sweeps pass as the engine's own writes; `sovrium seed` in any other mode, about to write a frozen table, is refused before it writes anything, and a deletion in another table whose cascade or set-null reaches a frozen table is refused whole.
- **Listed as the reader may read it**: a table's approvals list names only the tables the reader may read, and shows the message only to a reader who may read every table the request names.
- **How a request ends**: `approved` or `rejected` when approvers answered, `expired` at its deadline, `cancelled` when it ended without either (its run cancelled or failed, `sovrium seed --mode replace`, an erasure or a retention sweep removing its record); a status out of `pending` never changes again.
- **Ended like a record request**: by the decision, the deadline, or cancelling the run that raised it, the one road to undo a stuck freeze.

```yaml
automations:
  - name: budget-review
    trigger: { type: manual, requiredRole: member }
    actions:
      - name: financeReview
        type: approval
        operator: request
        props:
          approvers: [finance@acme.example]
          message: 'Please approve the 2027 budget'
          tables:
            names: [budget_lines, budget_totals]
            lock: true
```

### Configuration

```yaml
tables:
  - id: 1
    name: contracts
    fields:
      - { id: 1, name: title, type: single-line-text }
      - {
          id: 2,
          name: request_review,
          type: button,
          label: Request review,
          action: automation,
          automation: review-contract,
        }
automations:
  - name: review-contract
    trigger: { type: manual, requiredRole: member }
    actions:
      - name: legalReview
        type: approval
        operator: request
        props:
          approvers: [legal@acme.example]
          message: 'Please review this contract'
          record:
            table: contracts
            id: '{{trigger.data.input.recordId}}'
            lock: true
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                                             | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-APPROVAL-RECORD-001 | Pressing the record's review button raises the request on that record: its approvals list shows it pending and locking to a member who may read the record, and answers 404 to one who may not                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-002 | While a locking request waits, an admin's update and deletion of the record are refused with 409 naming the pending approval, a record step of another automation fails the same way, and another record of the table stays editable                                                                                                                                                  | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-003 | Once the approver approves, the record accepts changes again, and its approvals list shows the request approved, when, and the approver's display name                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-004 | A rejection releases the lock too, and the list shows the request rejected                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-005 | A request naming a record that does not exist fails its step before any approval is raised, and the run writes nothing                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-006 | Without `lock`, the record stays editable while its request waits, and the request is still listed on it                                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-007 | A second locking request on a record a request already locks fails its step saying the record is awaiting approval, and the first request is untouched                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-008 | A locking review added to an app whose tables already exist, on a database made before the lock, freezes the record after a restart with the tables unchanged                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-009 | Validate refuses a locking request whose table is a template, naming the step, and accepts the same request naming its table                                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-010 | Validate refuses a locking request whose record id comes from a webhook anyone may call, alone or as one entry of its trigger list, naming the step, and accepts it once the webhook requires a key                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-011 | On SQLite, a restart adding computed fields boots while a record is frozen, the frozen record gets its computed values, and it stays frozen                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-012 | Erasing an account whose contract is frozen by another member review succeeds: the contract goes with her and the request no longer waits                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-013 | A request whose id template spells the record id with a leading zero locks and is listed on the record as stored                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-014 | Starting a review on two tables raises one request listed on each of them, pending and locking, to a member who may read them, answers 404 to one who may not, and lists nothing on a table it does not name                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-015 | While a locking table request waits, an admin creating, changing or deleting a record of either table is refused with 409 naming the pending approval, a record step of another automation fails the same way, and a table the request does not name stays editable                                                                                                                   | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-016 | Once the approver approves a table request, both tables accept new records and changes again, and each lists the request approved, when, and the approver display name                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-017 | Cancelling the run that raised a locking table request ends it, both tables accept changes again, and each lists the request cancelled                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-018 | A second locking request naming a table a waiting request already freezes fails its step saying the table is awaiting approval, and the first request keeps waiting and locking                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-019 | Without lock, the tables of a waiting request take new records, changes and deletions, and the request is still listed on each, not locking                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-020 | Validate refuses a table request naming a table the app does not have, a table written as a template, or both a record and tables, each naming the step, and accepts the request naming its tables                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-021 | Validate refuses a locking table request in an automation a webhook without a key starts, naming the step, accepts it once the webhook requires a key, and accepts a table request that does not lock from the same open webhook                                                                                                                                                      | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-022 | A table request naming a table the starting member may not read fails its step before any approval is raised, and freezes nothing                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-023 | Validate refuses a locking table request raised by an auth trigger, a form, an automation failure, a record or comment event on a table someone not signed in can write, or a call from an automation an open webhook starts, each naming the step and the trigger, and accepts it on a schedule, on a record event of a members-only table, and when called from a manual automation | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-024 | Validate refuses a locking record request raised by an auth trigger or by a record event on a table anyone may update, whether or not its record comes from the trigger, naming the step and the trigger, and accepts it on a record event of a table only members may update                                                                                                         | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-025 | While a locking table request waits, linking or unlinking a record of a frozen table is refused with 409 naming the pending approval, whether the change is made on the frozen record or on the record of another table, and links between records of tables it does not freeze still change                                                                                          | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-026 | While a locking record request waits, linking or unlinking the frozen record is refused with 409 naming the pending approval, from the record itself and from the record on the other side, and another record still links                                                                                                                                                            | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-027 | A form writing to a table a waiting locking request freezes is answered 409 with the approval-lock sentence, the respondent reads that the form cannot be sent while it is reviewed, and nothing is stored                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-APPROVAL-RECORD-028 | A table approvals list names only the tables the reader may read, and gives the message only to a reader who may read every table the request names                                                                                                                                                                                                                                   | ✅     |

### Unit contracts (DEC-1470)

These rules are held below the E2E tier, each by a unit test beside the code it constrains:

- **Lock reconciliation** (`approval-lock-triggers.ts` and the boot step that applies it): given the automations, the statements create the lock on exactly the tables a `lock: true` request names and drop it from every other app table; they run on every boot, whether the tables' checksum changed or not; a table named twice gets one trigger.
- **Trigger names**: `approval_lock_` and 16 hex characters of SHA-256 over the physical relation's name; two relations whose names share their first 63 characters get two names; every name holds `approval_lock` and fits 63 characters.
- **Migration order**: a migration pass that rewrites rows (a formula backfill, the SQLite date normalisation, a table rebuild) emits the lock triggers' removal before its first row rewrite and their creation after its last, in one transaction, on both engines.
- **Engine writes exempt**: an AI field's write-back and a formula recomputation on a frozen record are not refused (PostgreSQL: the trigger function reads a transaction-local marker the engine sets; SQLite: the same writes run with the triggers set aside inside their transaction).
- **Seed replace**: `sovrium seed --mode replace` on a table holding frozen records succeeds, and the requests on the removed records are `cancelled`.
- **Erasure**: the statements the erasure runs before deleting or emptying records close every waiting request on those records (`cancelled`, no deciding approver, DEC-1518 A1 point 4) and cancel their runs, in the erasure's transaction.
- **Stored id**: the request keeps `String(row.id)` of the record it read, never the rendered template; the listing and the lock compare stored ids only.
- **Rename**: a boot renaming a table (same `id`) rewrites `record_table` of the requests raised on it.
- **One waiting lock per record**: a partial unique index on (`record_table`, `record_id`) over waiting locking requests; the second of two simultaneous locking requests fails its step with "awaiting approval".
- **Listing**: `locked` is true only while the request waits, locks, and its run waits on it; a request whose run was cancelled is listed `cancelled`, `locked: false`; a confidential automation's request is listed with no message.
- **Validate**: `lock: true` is refused with a templated `table`, and from every trigger outside DEC-1518 A1's list, whatever its `id` reads; it is accepted from a manual trigger, a record button, a schedule, an authenticated webhook, a record event on a table nobody signed out can write naming its own record, and a call from an automation itself accepted.

### Unit contracts for whole tables (DEC-1518)

- **Table lock reconciliation**: the boot statements put a table-freeze trigger (`BEFORE INSERT OR UPDATE OR DELETE`) on exactly the tables a `tables.lock: true` request names, and drop it from every other app table, on every boot; the engine-write exemptions of the record lock apply unchanged.
- **One waiting freeze per table**: a partial unique index on the table name over waiting locking table requests; the second of two simultaneous requests fails its step with "awaiting approval".
- **Validate**: the four refusal sentences of DEC-1518 point 2, each naming the automation and the step; a non-locking table request is accepted from any trigger.
- **Which triggers may raise a lock** (DEC-1518 A1 point 1): one unit case per trigger kind, refused with its reason (`auth`, any `form`, `signature`, `automation-failure`, a webhook without `auth`, a record or comment event on a table someone signed out can write, an `automation-call` with an open caller two automations up the chain) and accepted (`manual`, `cron`, a keyed webhook, a record event on a members-only table, an `automation-call` whose callers are all accepted, one no automation calls, and a cycle whose other entries are accepted). The `signature` case is held here only: its config needs a whole signing flow.
- **Links**: the links-only branch of a record update and the link table's own writes are refused when either linked record is frozen, or locked, with the approval-lock error, on both engines.
- **One waiting freeze per table, at the same moment**: two raises naming one table in two transactions end with one waiting request; the second step fails with "awaiting approval".
- **Abandoned freezes**: closing the freezes of runs that ended cannot race a raise in progress: a request whose run is still waiting is never closed.
- **Seed and cascades** (DEC-1518 A2 point 1): before its first write, `sovrium seed` in `if-empty` or `upsert` mode (local or with `--request`) lists the tables it would write (an `if-empty` table that already holds rows is skipped, so not listed; `--table` narrows the list) and, when one is frozen by a waiting locking table request, writes nothing in any table and exits 1 with `Error: Table '<name>' is awaiting approval, so nothing was seeded. Cancel the run that raised the request, or seed with --mode replace.` (the first frozen table in seed order). Held by a unit test whose seed set writes `contacts` before the frozen `budget_lines`: both tables keep exactly their rows before the run. `--mode replace` cancels the requests on the tables it empties and writes. A parent deletion whose cascade or set-null reaches a frozen table is refused whole.
- **Retention through a freeze** (DEC-1518 A2 point 2): the table retention sweep deletes the rows past their window in a frozen table, trashed or not, with the engine-write exemption the record lock already gives computed values (PostgreSQL: the transaction-local marker; SQLite: the triggers set aside inside its transaction), and counts none of them as kept. A waiting request whose record the sweep removes ends `cancelled` and its run is cancelled, in the sweep's transaction, as for an erasure; a table freeze keeps waiting. Held by a unit test on both engines: a frozen table with two rows past the window and one inside it ends with the one inside, the log line says `deleted 2`, and the table's request is still `pending`.
- **How a request ends**: a request whose deadline passed reads `expired` after its run is cancelled; an erased approver's decided request is listed without `decidedBy`.
- **Stored names**: a request keeps the table names as configured; a boot renaming a table (same `id`) rewrites them, as for record requests.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/approval/request.ts` (`props.record`)
- **Wire contract**: `src/domain/models/api/tables/approvals.ts`
- **The approval step**: `src/application/use-cases/automations/action-handlers/` (the `approval` handler and its request store)
- **Record writes the lock refuses**: the records API update and delete use-cases, and the record action handlers
- **E2E Spec**: `specs/automations/actions/approval-record.spec.ts`
- **Decision**: DEC-1464; whole tables, DEC-1518
