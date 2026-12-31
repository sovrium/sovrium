# What I Add Starts Empty

> **Feature Area**: App changes - the number and the stored name of what is added
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-numbers.spec.ts`
> **Decisions**: DEC-2191 in [decisions.md](../../decisions.md)
> **Companion Stories**: [change my app through my AI](edit-operations.md) (`US-AI-EDIT-OPERATIONS`), [the person decides first](edit-operations-consent.md) (`US-AI-EDIT-OPERATIONS-CONSENT`), [convert my tables](../../as-developer/cli/import/tables.md)

## Context

In the app's files, each detail and each kind of thing has a number. The database follows a detail
through a change of name by that number. So what is added needs a number, and a stored name, that
nothing before it had; otherwise it would be read as the earlier one under a new name.

---

## US-AI-EDIT-OPERATIONS-NUMBERS: What I add to my app starts empty

**As a** business owner,
**I want to** add a detail or a kind of thing after another one was removed, and find it empty,
**so that** what I add is new, whatever my app held before.

**Status**: `[x]` Complete

- **The number is a large one**, worked out from the app as it is and from what is added, for example
  `1734502817`. The same request on the same files gives the same number, so a yes given later still
  counts for the change that was shown. The details of a new kind of thing are numbered 1, 2, 3.
- **The label is what was said; the stored name may carry a number.** A detail called Note, added
  while the app's database still holds an earlier `note`, is stored as `note_2` and shown as Note.
- **A detail is the same one when its name is the same**, else when its written number is. The
  question asked before a change follows that, whatever happened to the numbers in the file.
- A number or a name a person writes in the files by hand is kept as written.
- **Taken means used before, as far as the app can tell**: in the files now, in the app's database, or
  in a saved version of the files.
- **A question compares with two states**: the files as they are, and what the database last took. A
  removal written earlier, before the app started again, is still asked about.
- **Going back in History does not ask about a detail worked out from others**: it can be worked out
  again. What people typed is still asked about.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                                                                               | Status |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-NUMBERS-001        | GIVEN clients whose last detail holds a value and is taken out of the file, WHEN another detail is added and the app starts, THEN the new detail is empty for everyone, and the other details are kept                                                                                                                  | ✅     |
| CLI-OP-NUMBERS-002        | GIVEN a detail taken out of the file, WHEN the same one is added again under the same words and the app starts, THEN it is empty, and its label is what was said                                                                                                                                                        | ✅     |
| CLI-OP-NUMBERS-003        | GIVEN the desktop window, WHEN a detail is removed with the person’s yes and another is added before the app starts, THEN the app starts and the new detail is empty                                                                                                                                                    | ✅     |
| CLI-OP-NUMBERS-004        | GIVEN a kind of thing emptied for good and removed, and the app started since, WHEN the same one is added again, THEN it is shown under the words said, and its first record has only its own entry in its history, and no comment                                                                                      | ✅     |
| CLI-OP-NUMBERS-005        | GIVEN a kind of thing that still holds a record, taken out of the file, WHEN another is added, THEN the change is refused and nothing is written, and the app refuses to start as it did, naming the first one and its record                                                                                           | ✅     |
| CLI-OP-NUMBERS-006        | GIVEN a kind of thing emptied for good and removed, and the app started since, WHEN a file of the same name is imported, THEN the app starts, and the first record of what was imported has only its own entry in its history                                                                                           | ✅     |
| CLI-OP-NUMBERS-007        | GIVEN a detail that was added, then gone back on, WHEN another detail is added, THEN it has a number the first one never had, the app starts, and it is empty                                                                                                                                                           | ✅     |
| CLI-OP-NUMBERS-008        | GIVEN recorded clients, WHEN one whole file opens a detail to more people and also gives the details new numbers, THEN the person is asked first about that detail, whatever the numbers in the file                                                                                                                    | ✅     |
| CLI-OP-NUMBERS-009        | GIVEN details numbered again after one of them is taken out of a whole file, WHEN that file is written, THEN the question about what would be lost names the detail that goes, and no other                                                                                                                             | ✅     |
| CLI-OP-NUMBERS-010        | GIVEN recorded clients, WHEN one whole file opens a kind of thing to more people and also gives it another number, THEN the person is asked first, whatever the number in the file; a file in which two kinds of thing exchange their numbers is refused                                                                | ✅     |
| CLI-OP-NUMBERS-011        | GIVEN kinds of thing numbered again, WHEN the same whole file takes a detail out, THEN the refusal names that detail and its kind of thing; a file in which two kinds of thing exchange their numbers is refused before that                                                                                            | ✅     |
| CLI-OP-NUMBERS-012        | GIVEN a file that moved the numbers of the kinds of thing, WHEN the person goes back on it, THEN the question names what really goes, and nothing that stays                                                                                                                                                            | ✅     |
| CLI-OP-NUMBERS-013        | GIVEN a detail that holds values, WHEN a detail worked out from others takes its name or its number, THEN the person is asked as for a removal                                                                                                                                                                          | ✅     |
| CLI-OP-NUMBERS-014        | GIVEN a detail taken out by an earlier write the app has not started on, WHEN a later change gives its name to a new one, THEN the person is asked; nobody is asked about a detail with a name and a number of its own, and the file is refused for the first one alone, while its kind of thing does not let values go | ✅     |
| CLI-OP-NUMBERS-015        | GIVEN a detail taken out by an earlier write, WHEN a later write lets its values go, THEN the refusal names it, once                                                                                                                                                                                                    | ✅     |
| CLI-OP-NUMBERS-016        | GIVEN a database out of reach, WHEN a detail taken out is added again, THEN it gets a name and a number no saved version of the file had, and is empty once the app starts                                                                                                                                              | ✅     |
| CLI-OP-NUMBERS-017        | GIVEN an app with no database yet, WHEN a detail is added under a name a saved version held, THEN that name is not given again                                                                                                                                                                                          | ✅     |
| CLI-OP-NUMBERS-018        | GIVEN a change made from another folder, WHEN a detail is added, THEN the database asked for the names taken is the one the project itself names                                                                                                                                                                        | ✅     |
| CLI-OP-NUMBERS-019        | GIVEN a kind of thing whose settings changed with a yes, then a detail taken out of it, WHEN a later write takes that detail's number, the app not started since, THEN the person is asked about it, and nothing is written                                                                                             | ✅     |
| CLI-OP-NUMBERS-020        | GIVEN a detail taken out by an earlier write, WHEN another one is removed, by an AI tool or in the window, THEN the question names every detail the next start lets go, and one yes is enough                                                                                                                           | ✅     |
| CLI-OP-NUMBERS-021        | GIVEN a database out of reach, WHEN a write takes the number or the name of a detail a saved version held, THEN the person is asked, its records said to be not counted; a detail with its own is written without a question                                                                                            | ✅     |
| CLI-OP-NUMBERS-022        | GIVEN a detail worked out from others, WHEN one people fill in takes its name or its number, THEN the person is asked as for a removal; one with a name and a number of its own is written without a question                                                                                                           | ✅     |
| CLI-OP-NUMBERS-REGRESSION | A detail removed and another added, the same kind of thing added again, an import, a going back, and the questions asked, on one app that starts each time                                                                                                                                                              | ✅     |

### Implementation References

- Where a number and a stored name are chosen: `src/domain/models/app/edit-operation-plan-service.ts`
  and `src/cli/commands/import/`.
- How the database follows a change of name:
  `src/infrastructure/database/schema-migration/rename-detection.ts`.
- What a question is asked about: `src/domain/models/app/record-exposure-service.ts` and
  `src/domain/models/app/tables/destructive-change-validation.ts`.
