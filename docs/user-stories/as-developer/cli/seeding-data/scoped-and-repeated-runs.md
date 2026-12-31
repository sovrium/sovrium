# Scoped And Repeated Seed Runs

> **Feature Area**: CLI - `sovrium seed` run one table at a time (`--table`) and replayed (`--mode upsert`)
> **Parent story**: [US-CLI-SEEDING-DATA](../seeding-data.md)
> **Source**: `src/application/use-cases/seed/seed-plan.ts`, `src/cli/commands/seed/resolve.ts`, `src/domain/models/seed/table-order.ts`
> **E2E Specs**: `specs/cli/seeding-data/scoped-and-repeated-runs.spec.ts`

---

## Overview

The manual's own recipe for a growing data set is to seed parents in one run and children in the next (`--table`), and to replay the same files with `--mode upsert` until the database matches them. This story holds that recipe for a real data set: a translatable unique field used as the merge key, a reference into a table seeded by an earlier run, a many-to-many link on one table with a many-to-one back from the other, and a malformed value in a file outside `--table`.

Each criterion that reaches the database runs on SQLite and PostgreSQL: a translatable value is JSON text on the first and `jsonb` on the second.

---

## US-CLI-SEEDING-DATA-SCOPED-AND-REPEATED-RUNS: Scoped And Repeated Seed Runs

**As a** template author or demo fleet operator,
**I want to** seed my tables one run at a time and replay the same files as often as I like, translatable keys and two-sided links included,
**so that** a data set grows table by table and every replay leaves the database exactly as the files describe it.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SEED-RUNS-001        | An upsert replay merged on a translatable unique field matches the row that field identifies in each language, reports it unchanged and inserts nothing, on SQLite and PostgreSQL                                                                                                                                                                                               | ✅     |
| CLI-SEED-RUNS-002        | An upsert replay with one language of a translatable field changed updates the matched row in place, never inserting a second one, on SQLite and PostgreSQL                                                                                                                                                                                                                     | ✅     |
| CLI-SEED-RUNS-003        | A reference into a table seeded by an earlier `--table` run is looked up on that table's seed file `mergeOn`, and points at the row the earlier run wrote, on both engines                                                                                                                                                                                                      | ✅     |
| CLI-SEED-RUNS-004        | Without a `mergeOn`, that lookup uses the table's plain unique columns and leaves a translatable one out, so the query never fails, on both engines                                                                                                                                                                                                                             | ✅     |
| CLI-SEED-RUNS-005        | When no row matches, the reference is refused with the existing "no existing row matches" message naming it, never a failed query, and nothing is written, on both engines                                                                                                                                                                                                      | ✅     |
| CLI-SEED-RUNS-006        | A many-to-many link on one table and a many-to-one back from the other seed in one run: rows first, junction rows once both tables are written, readable through the API                                                                                                                                                                                                        | ✅     |
| CLI-SEED-RUNS-007        | An upsert replay of that pair reports every table unchanged and keeps exactly one junction row, on both engines                                                                                                                                                                                                                                                                 | ✅     |
| CLI-SEED-RUNS-008        | `--table` seeds the tables it names when a file outside it holds a malformed token: that file is read for its keys only; a run that writes it still refuses the token                                                                                                                                                                                                           | ✅     |
| CLI-SEED-RUNS-009        | A seed value that begins with a backslash is stored literally, without the backslash, so text carrying a `{{…}}` that is not a date seeds as written                                                                                                                                                                                                                            | ✅     |
| CLI-SEED-RUNS-010        | The seeding article names the backslash escape, the `--table` scope rule, translatable merge keys and many-to-many ordering                                                                                                                                                                                                                                                     | ✅     |
| CLI-SEED-RUNS-011        | In an app serving customer organisations, `--organization <id>` writes the rows of that one: a replay matches its rows alone, a replace empties them alone, and the same file seeds another with the same unique values, on both engines                                                                                                                                        | ✅     |
| CLI-SEED-RUNS-012        | That app refuses a run naming no organisation, an unknown one or a closed one, and a replace of a shared table, writing nothing and saying what to add; a run of shared tables alone names none                                                                                                                                                                                 | ✅     |
| CLI-SEED-RUNS-013        | In that app, a replace for one organisation is refused while a record of another still links to one it would remove, naming the table and how many hold it, and changes nothing; once that link is gone the same run replaces the rows                                                                                                                                          | ✅     |
| CLI-SEED-RUNS-014        | In that app, a replace for one organisation also removes the files of the comments that go with its records: they are neither listed nor stored any more, and those of another stay, on both engines                                                                                                                                                                            | ✅     |
| CLI-SEED-RUNS-015        | A record keeps the number its seed file gives its `autonumber` field, and a record without one, the field absent or left empty, takes the next number after the highest, in the order of the file, wherever the numbered records stand in it; the next record added goes on from there, and loading the same files again with `replace` gives the same numbers, on both engines | ✅     |
| CLI-SEED-RUNS-016        | A replay that adds records to a table goes on numbering after the highest number the table or the file holds; a number another record already has is refused, naming the file, and that record is not written, on both engines                                                                                                                                                  | ✅     |
| CLI-SEED-RUNS-017        | A list imported into a table of the app, of which only some rows carry a number, follows the same rule, on a first import and on a later one that adds rows, on both engines                                                                                                                                                                                                    | ✅     |
| CLI-SEED-RUNS-REGRESSION | A data set seeded one table at a time, with translatable keys and a two-sided link, replays unchanged                                                                                                                                                                                                                                                                           | ✅     |

Two tables each holding a many-to-one to the other are still refused by name as a dependency cycle: that guard is `CLI-SEED-016` of the parent story.

### A translatable merge key matches per language (`-001`, `-002`)

A translatable field keeps one value per language in its own column, and `unique: true` on it holds each language unique. Naming such a field in `mergeOn` matches the existing row whose value in each language equals the file's, the same row the per-language unique index identifies, rather than refusing the key (DEC-1131). On SQLite the stored map is JSON text whose key order is not the file's; on PostgreSQL it is a `jsonb` object. Both must match.

### The earlier table's own merge key (`-003` to `-005`)

A reference into a table the run does not write is resolved from the database. It is matched on that table's seed file `mergeOn` whether or not the table is in `--table`; without one, on its plain unique columns. A translatable unique column is not a parameter to bind: it is compared per language or left out.

### A many-to-many link never closes a cycle (`-006`, `-007`)

Junction rows are written after the rows of both tables they join, the same second write a self-referencing link uses. So tables are ordered on their many-to-one and one-to-one links alone; a many-to-many field orders nothing.

### Out-of-scope files and the escape (`-008` to `-010`)

`--table` limits what the run writes, so it limits what is value-planned too: a file outside it is read for the keys a reference may name, and its values are not planned. A run that does write the file still refuses a malformed token in it. The escape the refusal suggests (a leading `\`, stored without it) is pinned by `-009`, and `-010` puts it in the manual beside the tokens.

### Records of which only some carry their number (`-015` to `-017`)

A person's own list often holds a number on some records and none on others: the ones filed before the numbering started, the ones the old tool never numbered. **A record keeps the number written for it; one without takes the next after the highest, in the order of the file** (DEC-2190). The highest is counted over the records the table already holds, those in the trash included, and the numbers of the records the run adds.

| Written in the file, in order | Numbers given |
| ----------------------------- | ------------- |
| 41, none                      | 41, 42        |
| none, 1                       | 2, 1          |
| none, 5, none                 | 6, 5, 7       |

A gap is left as it is: a missing number may be a record the old tool deleted, and people quote numbers. A number is never moved to make room for another, so one written twice, or already held in the table, is refused.

In a file in which no record carries a number, the database numbers the records in the order they are written. A field written but left empty (`ticket:` or `''`) is no number, as an empty date is no date.

### Implementation References

- **Translatable merge key**: `src/infrastructure/database/table-queries/batch/batch-upsert.ts` (`findExistingRecord`), `src/domain/models/seed/seed-replay-service.ts` (`isUnchangedSeedRow`), `src/cli/commands/seed/upsert.ts` (`indexUpsertedKeys`), `src/application/use-cases/seed/seed-translatable.ts`
- **Cross-run lookup**: `src/cli/commands/seed/resolve.ts` (`identifyingColumns`, `findExistingId`), `src/application/use-cases/seed/seed-plan.ts` (`resolveUpsertMergeKeys`, the `mergeOn` of a table outside `--table`)
- **Many-to-many ordering**: `src/domain/models/seed/table-order.ts` (`OWNING_RELATION_TYPES`, `collectSeedTableEdges`), `src/cli/commands/seed/write.ts` and `src/cli/commands/seed/links.ts` (junction rows after every table)
- **Scope before values**: `src/application/use-cases/seed/seed-plan.ts` (`buildSeedPlan`), `src/application/use-cases/seed/seed-values.ts` (`planString`, the escape)
- **Numbers**: `src/domain/models/seed/seed-number-service.ts` (the rule), `src/cli/commands/seed/autonumber.ts` (the highest number held, and PostgreSQL's counter after a load)
- **Manual**: `src/cli/commands/cli-seed.docs.md`, `src/cli/commands/cli-seed-accounts.docs.md`
- **Unit**: `src/domain/models/seed/table-order.test.ts`, `src/domain/models/seed/seed-replay-service.test.ts`, `src/application/use-cases/seed/seed-plan.test.ts`
- **E2E Spec**: `specs/cli/seeding-data/scoped-and-repeated-runs.spec.ts`
