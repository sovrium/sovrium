# An App I Changed Always Starts

> **Feature Area**: App changes - what a change does to the records already there, and what is checked before it is written
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-starts.spec.ts`
> **Decisions**: DEC-2173 in [decisions.md](../../decisions.md)
> **Companion Stories**: [keep changing my app after the first day](edit-operations-coverage.md) (`US-AI-EDIT-OPERATIONS-COVERAGE`), [what changes when a detail changes](../../as-developer/migrations/schema-evolution.md) (`US-MIGRATIONS-SCHEMA-EVOLUTION-PROPERTIES`)

## Context

A detail can lose a choice, become a number or start to say when a record was added. Each of these
meets the records already there. A change that the file accepts and the records do not leaves an app
that no longer starts, which is the one fault a person cannot repair by asking.

---

## US-AI-EDIT-OPERATIONS-STARTS: An app I changed always starts

**As a** business owner,
**I want to** change what my app keeps while it already holds my records,
**so that** the app opens after each change, with everything I did not ask to lose.

**Status**: `[x]` Complete

### What happens to the records

A choice that goes, or a kind of detail that changes, takes with it only the values that no longer
fit. They are counted and asked first, and asking again does not bring them back. A detail that must be filled takes
its starting choice; without one, the answer says which records to change first and asks nothing.

Adding a choice never takes another one away. The list of choices is sent whole, so a list that adds
one and leaves out one that records hold is not made and not asked about: the answer gives the whole
list to send. Taking a choice out is asked for alone.

### What is checked, and when

The app's own database is asked before anything is written, running or not. A question is only asked
about a change that can be made.

### Implementation References

- Planners: `src/domain/models/app/edit-operation-change-plan-service.ts`, `src/domain/models/app/edit-operation-remove-plan-service.ts`
- Writer: `src/cli/commands/mcp-config-write-boot-checks.ts`, `src/cli/commands/app-prelude-dropped-data.ts`
- Migrations: `US-MIGRATIONS-SCHEMA-EVOLUTION-PROPERTIES`

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                      | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-OP-STARTS-001        | GIVEN a step whose kind is Call, WHEN Call is dropped from the kinds and the person says yes, THEN the app starts, that step has no kind, and the other step keeps its own; two kinds in use dropped at once are asked about once, counting both steps                         | ✅     |
| CLI-OP-STARTS-002        | GIVEN a detail that must be filled and starts at New, WHEN the choice Won is dropped and the person says yes, THEN the app starts and the record that held Won holds New                                                                                                       | ✅     |
| CLI-OP-STARTS-003        | GIVEN a detail that must be filled and has no starting choice, WHEN a choice a record holds is dropped, THEN it is refused without any question, naming the one record to change first, and the file is unchanged                                                              | ✅     |
| CLI-OP-STARTS-004        | GIVEN a record tagged Red and Blue, WHEN Red is dropped from the tags, THEN the person is asked about one record, and after the yes the app starts with that record tagged Blue                                                                                                | ✅     |
| CLI-OP-STARTS-005        | GIVEN a record of kind Call, WHEN the choices are sent as "email", "CALL" and "By hand", THEN nothing is asked, the app starts, and that record is of kind CALL                                                                                                                | ✅     |
| CLI-OP-STARTS-006        | GIVEN one note holding "42" and one holding "hello", WHEN the note becomes a number, THEN one record is counted, and after the yes the app starts with 42 kept and the other empty                                                                                             | ✅     |
| CLI-OP-STARTS-007        | GIVEN one note holding a day and one holding "hello", WHEN the note becomes a date, THEN one record is counted, and after the yes the day is kept and the other is empty                                                                                                       | ✅     |
| CLI-OP-STARTS-008        | GIVEN records already there, WHEN "added on" and "changed on" are added, THEN the app starts and each record shows the moment it was recorded                                                                                                                                  | ✅     |
| CLI-OP-STARTS-009        | GIVEN records already there, WHEN "added by" is added, THEN the app starts, those records name nobody, and a new record names who added it                                                                                                                                     | ✅     |
| CLI-OP-STARTS-011        | GIVEN a stopped app whose records do not fit a change written in the whole file, WHEN that file is written, THEN it is refused, naming the detail, and the file is unchanged                                                                                                   | ✅     |
| CLI-OP-STARTS-012        | GIVEN a total worked out from the price, WHEN the price is removed, THEN it is refused without any question, naming the total, and the file is unchanged                                                                                                                       | ✅     |
| CLI-OP-STARTS-013        | GIVEN a detail listed on a page, asked by a form and set by an automation beside another, WHEN it is removed and the person says yes, THEN the app starts and none of the three names it, while each keeps the rest                                                            | ✅     |
| CLI-OP-STARTS-014        | GIVEN tasks, WHEN a detail called Order is added, THEN it is done, the app starts and shows Order                                                                                                                                                                              | ✅     |
| CLI-OP-STARTS-015        | GIVEN an app holding records, WHEN each kind of operation is made on it one after the other, THEN the app starts after every one that answers done                                                                                                                             | ✅     |
| CLI-OP-STARTS-016        | GIVEN a record in the trash, the only one holding a value, WHEN the choice it holds is dropped, its kind changed or its detail removed, THEN it is counted as any other, and after the yes the app starts with that record still in the trash                                  | ✅     |
| CLI-OP-STARTS-017        | GIVEN a record in the trash, WHEN it holds a choice nothing can stand in for, lacks a value that must be filled, or is the last of its kind of thing, THEN the change is refused without any question, saying that the record is in the trash                                  | ✅     |
| CLI-OP-STARTS-018        | GIVEN a detail starting at New, WHEN the choices are sent in capitals, THEN the app starts, the records follow, and a new record starts at NEW                                                                                                                                 | ✅     |
| CLI-OP-STARTS-019        | GIVEN stages starting at New, held by one step, and Lost, held by none, WHEN both are dropped with the person’s yes, THEN the answer names both, and says that a new step starts with no stage                                                                                 | ✅     |
| CLI-OP-STARTS-020        | GIVEN steps that hold values, WHEN a choice, a kind of detail or a detail is to go, THEN the card counts them and says, in the language of the window, that asking again does not bring them back; it names no undo                                                            | ✅     |
| CLI-OP-STARTS-022        | GIVEN a choice, then a detail, that steps held and that went with the person's yes, WHEN the person goes back in History to before that change, THEN the app starts and each step holds its value again                                                                        | ✅     |
| CLI-OP-STARTS-023        | GIVEN a detail that went with the person's yes, WHEN more changes are made than the app keeps versions of its files, the app starts, and the person goes back in History to before the first, THEN the app starts and each step holds its value again                          | ✅     |
| CLI-OP-STARTS-024        | GIVEN values a change took that no copy holds, WHEN the person asks to go back to before it, THEN the card counts them as values that cannot come back, in the language of the window, before any yes, and the others return after it                                          | ✅     |
| CLI-OP-STARTS-025        | GIVEN a step with a note and one whose note is a blank text, WHEN the note is to go, THEN the card counts one                                                                                                                                                                  | ✅     |
| CLI-OP-STARTS-026        | GIVEN a detail that went with the person's yes, WHEN another is added before the app starts again, THEN the app starts and the new detail is empty                                                                                                                             | ✅     |
| CLI-OP-STARTS-027        | GIVEN a detail that went, and another added since that a step holds a value in, WHEN the person goes back in History to before the first change, THEN the card counts that value as deleted, and after the yes each step holds only its own first value again                  | ✅     |
| CLI-OP-STARTS-028        | GIVEN a going back that put the app's files back and stopped before the values, WHEN the person goes back in History on that same change again, THEN the app starts and each step holds its value again                                                                        | ✅     |
| CLI-OP-STARTS-029        | GIVEN an app that runs and does not take the files put back until it is started again, WHEN the person goes back to before a detail went, THEN she is told which values are not back yet, in the language of the window, and going back once more after that start brings them | ✅     |
| CLI-OP-STARTS-030        | GIVEN a going back that deletes a value, WHEN Sovrium is ended once the app's files are back, THEN History has a line on top that says it stopped on the way, in the language of the window, and going back on that line brings the value back                                 | ✅     |
| CLI-OP-STARTS-031        | GIVEN a detail that alone has a rule of its own, WHEN it is removed, THEN its rule goes with it, no empty list of rules stays, and the app starts; when another detail has a rule as well, that rule stays as it was                                                           | ✅     |
| CLI-OP-STARTS-032        | GIVEN a day, a moment and a rating, WHEN each is asked to start with "the day after the fair", THEN it is refused without any question, saying how a day is written, and the file is unchanged; "Today" is taken, and a new record starts with that day                        | ✅     |
| CLI-OP-STARTS-033        | GIVEN a detail offering New, Won and Lost, WHEN an automation sets it to Sold, a choice it does not offer, THEN refuse it, name the three and write nothing; "won" sets Won                                                                                                    | ✅     |
| CLI-OP-STARTS-034        | GIVEN details without numbers, WHEN one between two others is removed with the person’s yes, THEN the app starts, the others keep their values, and going back in History brings it back where it stood, with its own                                                          | ✅     |
| CLI-OP-STARTS-035        | GIVEN a kind of thing renamed in the file while the app was stopped, WHEN a detail its records hold is removed, THEN the person is asked first, the number of records being unknown, and after the yes the app starts with every record                                        | ✅     |
| CLI-OP-STARTS-036        | GIVEN a running app whose steps are of kind Email and Call, WHEN Letter is sent as the only kind, THEN nothing is written and nothing is asked, and the answer holds the call with every kind and Letter; that call sent as it is adds Letter, and each step keeps its kind    | ✅     |
| CLI-OP-STARTS-037        | GIVEN a kind that only a step in the trash holds, and a kind that no step holds, WHEN a list adds a kind and leaves the first out, THEN it is refused without any question; when it leaves the second out, it is done without any question and every step keeps its kind       | ✅     |
| CLI-OP-STARTS-039        | GIVEN a detail removed with the person’s yes, which the app has not let go yet, and a value typed in it since, WHEN she goes back, THEN no record is lost: that value stays, one emptied stays empty, and it is the same when two changes are gone back on in a row            | ✅     |
| CLI-OP-STARTS-REGRESSION | A dropped choice, a kind changed, "added on" added, and a refusal that asks nothing, on one app that starts each time                                                                                                                                                          | ✅     |

Withdrawn ([DEC-2174](../../decisions.md)): `CLI-OP-STARTS-010`, `-021`. The ids are not used again.
