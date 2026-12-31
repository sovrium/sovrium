# Editability Hints

> **Feature Area**: Tables — Business Rules (what a reader may still change)
> **Wire schema**: `src/domain/models/api/tables/record-blocks.ts` (`recordLocksSchema`, the `_locks` block of `recordSchema`)

---

## US-TABLES-BUSINESS-RULES-EDITABILITY-HINTS: Know Before Writing What a Rule Will Refuse

**As a** developer,
**I want to** read on each record which fields its table's rules keep the reader from changing, and which values a workflow field may move to,
**so that** a form, a drawer, a grid or my own client can disable what would be refused instead of letting the person type and fail.

### Behaviour

- **`_locks` beside `fields`.** `{ fields: [...] | '*', delete?: true, next?: { <field>: [...] }, reasons?: { <field>: <message> } }`, decided on the stored record for the reader.
- **Absent without rules**, and absent when nothing is locked.
- **For this reader.** A rule whose `exemptRoles` names the reader locks nothing for her.
- **Never more than she may read.** No field she may not read appears in it.
- **List and record.** A single-record read judges every rule, across a relationship too; a list judges the rules that read the record's own columns.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-RULES-033 | A locked record read through the records API carries `_locks` naming the locked fields, the delete lock, the next values and the reasons | ✅     |
| APP-TABLES-RULES-034 | A record of a table without rules, or that no rule locks, carries no `_locks`                                                            | ✅     |
| APP-TABLES-RULES-035 | A reader whose role a rule exempts reads no lock from that rule                                                                          | ✅     |
| APP-TABLES-RULES-036 | A locked field the reader may not read is named neither in `fields` nor in `reasons`                                                     | ✅     |

### Implementation References

- **Wire schema**: `src/domain/models/api/tables/record-blocks.ts`
- **Schema**: `src/domain/models/app/tables/rules.ts`
- **Docs fragment**: `src/domain/models/app/tables/table-rules.docs.md`
- **Decision**: DEC-1045 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                                 | Title                                       | Spec Count | Status   |
| ------------------------------------------ | ------------------------------------------- | ---------- | -------- |
| US-TABLES-BUSINESS-RULES-EDITABILITY-HINTS | Know Before Writing What a Rule Will Refuse | 4          | Complete |
| **Total**                                  |                                             | **4**      |          |
