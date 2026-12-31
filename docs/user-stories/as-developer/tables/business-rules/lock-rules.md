# Lock Rules

> **Feature Area**: Tables — Business Rules (lock)
> **Schema**: `src/domain/models/app/tables/rules-lock.ts` (`LockRuleSchema`), listed under `rules` in `src/domain/models/app/tables/table.ts`

---

## US-TABLES-BUSINESS-RULES-LOCK-RULES: Lock a Record's Fields on Its State

**As a** developer,
**I want to** declare that some fields of a record, or the whole record, can no longer change once the record reaches a state,
**so that** an invoice keeps its number once it is validated, and its lines stay as they were, whoever writes and through whichever door.

### Configuration

```yaml
tables:
  - name: invoices
    fields:
      - { name: number, type: single-line-text }
      - { name: amount, type: decimal }
      - { name: status, type: single-select, options: [draft, validated, paid] }
    rules:
      - name: invoice-frozen-once-validated
        kind: lock
        when: { field: status, operator: in, value: [validated, paid] }
        fields: [number, amount]
        message: "The invoice number can't change after validation."
  - name: invoice_lines
    fields:
      - { name: label, type: single-line-text }
      - { name: invoice, type: relationship, relatedTable: invoices, relationType: many-to-one }
    rules:
      - name: lines-frozen-with-invoice
        kind: lock
        when: { field: invoice.status, operator: in, value: [validated, paid] }
        blocks: [update, delete]
        message: This invoice is validated; its lines can no longer change.
```

### Behaviour

- **Judged on the stored record.** A lock applies while the record as it is stored matches `when`. A write that changes a locked field is refused with `400` and the rule's message; a write that sends a locked field its current value passes, so a form re-posting every field still saves the free ones.
- **Which fields.** `fields` lists the locked fields. Left out, every field a caller can write is locked, less those `except` lists. `fields` and `except` cannot be combined.
- **Delete.** `blocks: [delete]` refuses deleting a locked record, with the same `400`.
- **Restore.** A lock that refuses deleting a record also refuses restoring it from the trash while the trashed record matches `when`, one record or many, with the same `400` and message: a record it would keep from leaving the table is kept from coming back unjudged.
- **Delete for good.** A lock that refuses deleting a record also refuses deleting it for good while it sits in the trash and matches `when` — a permanent delete, a purge, or a batch deleting for good — with the same `400` and message; the record stays in the trash. A purge removes the record's stored files only once the record itself is gone, so a refused purge keeps them.
- **Upsert.** The records an upsert matches are judged like any update, inside the write; one refused row writes none of the upsert's rows. A row that changes a record an earlier row of the same upsert matched or created is judged on the record those earlier rows leave.
- **Never on a create.** A record that does not exist yet has no stored state to lock.
- **Everyone is bound.** An admin and the top role are bound like any other caller; a role listed in `exemptRoles` is not.
- **One relationship deep.** `when` may read a field of the record a many-to-one relationship points to, as a row rule does.
- **A default message.** A lock without a `message` reads « <Label> can no longer be changed. » for the field it holds, naming the field by its `label`, or, without one, by its column name made readable (`expense_date` reads « Expense date »); a lock holding the whole record, with neither `fields` nor `except`, reads « This record can no longer be changed. ». The record's `_locks` gives the same copy as its reasons.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                                           | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-RULES-001 | A write changing a locked field of a record that matches the lock is refused with `400`, the rule's name and its message, and the record keeps its value                                                                                            | ✅     |
| APP-TABLES-RULES-002 | A write sending a locked field its current value, beside a change to a free field, is saved                                                                                                                                                         | ✅     |
| APP-TABLES-RULES-003 | A lock naming `fields` leaves the other fields free, and a lock naming `except` locks every writable field but those                                                                                                                                | ✅     |
| APP-TABLES-RULES-004 | A lock blocking `delete` refuses deleting a locked record with `400`, and the record stays                                                                                                                                                          | ✅     |
| APP-TABLES-RULES-005 | A record that does not match the lock is changed freely, and creating a record that would match it is accepted                                                                                                                                      | ✅     |
| APP-TABLES-RULES-006 | An admin is refused like a member                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-RULES-007 | A caller whose role the rule lists in `exemptRoles` changes the locked field                                                                                                                                                                        | ✅     |
| APP-TABLES-RULES-008 | A lock reading a field of the parent record through a many-to-one relationship locks the child records while the parent matches                                                                                                                     | ✅     |
| APP-TABLES-RULES-009 | The config is refused when a lock names a field the table does not declare, a computed field, both `fields` and `except`, or a `$currentUser` value                                                                                                 | ✅     |
| APP-TABLES-RULES-052 | A lock whose condition names `$currentUser` in a list entry or in a spelling the engine does not resolve (an unknown property, another letter case) is refused as one naming a known reference is, by `sovrium validate` and when the server starts | ✅     |
| APP-TABLES-RULES-037 | A lock with no `message` refuses, and `_locks` reads, a default naming the field by its label or readable column name, or the record if it names none                                                                                               | ✅     |
| APP-TABLES-RULES-038 | An update whose stored record cannot be read before the rules are judged is refused, never written unjudged                                                                                                                                         | [ ]    |
| APP-TABLES-RULES-040 | Of two writes reaching the same record at once, the second is judged on the record the first left, so a lock cannot be slipped past by racing it                                                                                                    | ✅     |
| APP-TABLES-RULES-042 | Of two upserts matching the same record at once, the second is judged on the record the first left, and a refused upsert writes none of its rows                                                                                                    | ✅     |
| APP-TABLES-RULES-044 | A lock refusing delete refuses restoring a matching record from the trash, one or many, and a record it does not match is restored                                                                                                                  | ✅     |
| APP-TABLES-RULES-046 | A lock refusing delete refuses deleting a matching trashed record for good, permanently or by purge, and the record stays in the trash                                                                                                              | ✅     |
| APP-TABLES-RULES-047 | A batch deleting records for good is refused whole when a lock refusing delete matches one of its trashed records, naming it at its position                                                                                                        | ✅     |
| APP-TABLES-RULES-048 | An upsert row changing a record an earlier row of the same upsert matched or created is judged on what those rows leave, and a refusal writes none of its rows                                                                                      | ✅     |

### Notes

- **`APP-TABLES-RULES-038` is unit-test-only.** A failed read of the stored record cannot be provoked from an E2E spec while leaving the write itself able to succeed (the test server connects with full rights, and a dropped or renamed table fails the write too). Its coverage is a unit test of the update orchestration with a failing read step: the write is not attempted, and the caller is answered an error, never a `200`.
- **Judged against the record as it is written (`APP-TABLES-RULES-040`).** The stored record is read, and the rules judged, inside the write's own transaction. On PostgreSQL the write first takes a transaction-scoped advisory lock per record (`pg_advisory_xact_lock`, ids in sorted order) — not `SELECT … FOR UPDATE`, which PostgreSQL refuses through the join/CTE view a table with a lookup, rollup or count reads from; SQLite runs one transaction at a time (`BEGIN IMMEDIATE`). A second write reaching the same record meanwhile waits, then is judged on the record the first left (a record gone meanwhile answers `404`). A single-record update also compares the record's `updatedAt` with the one its rules were judged on (a client-sent `updatedAt` still wins); should a write that bypasses the rules (seed, raw SQL) have moved it, the update is refused with `409 CONFLICT`, nothing written, not retried. Deletes and batch writes rely on the lock and the in-transaction judgement. A restore and a delete for good (permanent, purge, or batch) judge the row as it is stored, in the trash or not. Rules judge the records a write names; what a delete does to the records linked to them is the relationship's own `onDelete`.

### Implementation References

- **Schema**: `src/domain/models/app/tables/rules-lock.ts`, `src/domain/models/app/tables/rules.ts`
- **Config-time checks**: `src/domain/models/app/tables/business-rule-validation.ts`
- **Docs fragment**: `src/domain/models/app/tables/table-rules.docs.md`
- **Decision**: DEC-1045 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                          | Title                               | Spec Count | Status  |
| ----------------------------------- | ----------------------------------- | ---------- | ------- |
| US-TABLES-BUSINESS-RULES-LOCK-RULES | Lock a Record's Fields on Its State | 17         | Partial |
| **Total**                           |                                     | **17**     |         |
