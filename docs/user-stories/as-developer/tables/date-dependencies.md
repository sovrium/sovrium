# Date Dependencies

> **Feature Area**: Tables — Date Dependencies
> **Schema**: `src/domain/models/app/tables/date-dependencies.ts`
> **API Routes**: none of its own; every record write path applies it

---

## US-TABLES-DATE-DEPENDENCIES: Move the Records That Follow a Record Whose Dates Moved

**As a** developer whose users plan work as tasks that wait on other tasks,
**I want to** declare a table's start date, end date and the link to the records that must end first,
**so that** when a record's end moves, the records that follow it move with it, keeping their length, without anyone moving them by hand.

### Why the neighbouring mechanisms do not keep a schedule

| Existing mechanism                      | Why it does not keep a schedule                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A `relationship` from a table to itself | Records which task blocks which, but nothing moves when a date does.                                          |
| A record-updated automation             | Can move the next record, but runs after the write, one level at a time, and outside the write's transaction. |

### Comparable products

| Product      | Date dependencies                                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Airtable** | A dependency field on a table with a start and an end date; "flexible" pushes a successor only when it would start too early, "fixed" keeps every gap. |
| **Baserow**  | Date dependency: linked rows shift when a predecessor's date moves, keeping their duration.                                                            |
| **Notion**   | Dependencies between items on a timeline: moving a blocking item can shift the items it blocks.                                                        |

### Configuration

```yaml
tables:
  - id: 1
    name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: starts_on, type: date }
      - { id: 3, name: ends_on, type: date }
      - id: 4
        name: blocked_by
        type: relationship
        relatedTable: tasks
        relationType: many-to-many
    dateDependencies:
      start: starts_on
      end: ends_on
      predecessors: blocked_by
      mode: push
      gap: 0
```

### Behaviour

A record's bound is the latest end among its predecessors, plus `gap` days; on date fields a record may start the day after that end. With `push`, the default, a record that would now start before its bound is moved so it starts on it, and its end moves by the same number of days; it is never moved earlier. With `keep-gap`, a record moves by exactly as much as its bound moved, earlier or later. A record without a start or an end is never moved, and a predecessor without an end is not counted.

The moves cascade to the records that follow the moved ones, each record moving at most once, so records that wait on each other in a loop stop where they began; once the write is stored, no record starts before the end of any of its predecessors, however the records are stored. Only a change of a record's end, through a single update, a batch update, an edit form or an automation's record step, moves anything: linking a new predecessor, a create, an upsert and an import move nothing. They are made in the same write as the change that caused them, on SQLite and PostgreSQL alike, and the automations, webhooks and realtime notices of each moved record start once the write is stored. A write that would move more than 1,000 records is refused and stores nothing.

The moves are the table's rule: they reach records the writer may not read or update, as a formula does, and the answer shows only the record she wrote. A move a moved record refuses, by a business rule, a waiting approval or a value its unique field already holds, refuses the whole write with one fixed sentence, naming neither the record nor the cause.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                    | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-DATE-DEPENDENCIES-001        | When a task's end moves past the start of the task that follows it, that task starts the day after and keeps its length                                                                                                      | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-002        | In push mode, a task that still starts after its predecessor's new end does not move, and a task never moves earlier                                                                                                         | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-003        | In keep-gap mode, a task moves by exactly as much as its predecessor's end moved, earlier or later, and a gap of days is kept                                                                                                | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-004        | The moves cascade down a chain of tasks in the same write, and tasks that wait on each other in a loop are each moved once                                                                                                   | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-005        | A move reaches a task the writer may not read, and the answer to her write shows only her own task                                                                                                                           | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-006        | A move a following task's record-state lock refuses refuses the whole write with the dependency sentence, and nothing moves                                                                                                  | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-007        | A record-updated automation runs once for each moved task, after the write is stored                                                                                                                                         | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-008        | A start that is not a date, a start and end of different kinds and predecessors that do not link the table to itself are each refused, naming the table                                                                      | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-009        | After a move, no record starts before the end of any of its predecessors, whatever order the records are stored in                                                                                                           | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-010        | A move refused by a following record she may not read, held by a waiting approval, refuses her write with the dependency sentence, and nothing moves                                                                         | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-011        | Date dependencies whose start is `created_at` declared as a datetime are refused at start, naming the table, the field and to write a date field of the author's own; starting on such a field, the records that follow move | ✅     |
| APP-TABLES-DATE-DEPENDENCIES-REGRESSION | A team moves a task and its plan follows it, on records its members may not all see                                                                                                                                          | ✅     |

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` DEC-1517
- **Schema**: `src/domain/models/app/tables/date-dependencies.ts` (`TableDateDependenciesSchema`), wired as `dateDependencies` in `src/domain/models/app/tables/table.ts`; the config refusals are in `date-dependencies-validation.ts` beside it
- **Write programs**: `src/application/use-cases/tables/write-record-programs.ts` and `src/application/use-cases/tables/batch-operations.ts`, where every write path meets
- **One write**: the `RecordWriteUnit` port and `afterCommit`
- **Business rules**: `src/domain/models/app/tables/rules-lock.ts` (record-state locks a move must respect)
- **E2E Spec**: `specs/tables/date-dependencies.spec.ts`

---

## Coverage Summary

| User Story                  | Title                                                   | Spec Count            | Status   |
| --------------------------- | ------------------------------------------------------- | --------------------- | -------- |
| US-TABLES-DATE-DEPENDENCIES | Move the Records That Follow a Record Whose Dates Moved | 10                    | Complete |
| **Total**                   |                                                         | **10 + 1 regression** |          |
