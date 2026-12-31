# My App Changes the Same Way in One File or in Many

> **Feature Area**: App changes - the file a change is written to, and how the whole project is put back
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-files.spec.ts`
> **Decisions**: DEC-2173 in [decisions.md](../../decisions.md)
> **Companion Stories**: [keep changing my app after the first day](edit-operations-coverage.md) (`US-AI-EDIT-OPERATIONS-COVERAGE`), [the builder’s History](../../as-developer/cli/commands/assist.md) (`US-CLI-COMMANDS-ASSIST`), [the layout of an app](app-layout.md) (`US-AI-APP-LAYOUT`)

## Context

An app made from a template, or one a developer tidied, is written in many small files joined by
`$ref`. A change must reach whichever of them holds the part it touches.

---

## US-AI-EDIT-OPERATIONS-FILES: My app changes the same way in one file or in many

**As a** business owner,
**I want to** ask for the same changes whether my app is written in one file or in many,
**so that** I never have to know how it is laid out, and going back in History always gives me back the app I had.

**Status**: `[x]` Complete

### Where a change is written

In the file that holds the part it changes. When a change touches several files, all of them are
written or none is. Comments and layout stay. A file used in several places is changed once when the
change is the same for all of them.

### Where a new part goes, and what a removed one takes with it

A new part has a file of its own, at the place [the layout of an app](app-layout.md) gives it, whatever
way the app was written. A removed part takes its file, and the pieces no other part uses. What exists
is never moved, and a rename never renames a file.

### What is never touched

A file outside the project folder, one the root does not reach, or one reached through a link to
elsewhere.

### Implementation References

- Which file owns a position, and the way back: `src/domain/kernel/config-parsing/ref-write-back.ts`
- Where a new part goes: `src/domain/models/app/app-file-layout.ts`, `src/domain/models/app/app-file-placement-service.ts`
- Writer and history: `src/cli/commands/mcp-config-write-operations.ts`, `src/cli/commands/assist-history.ts`, `src/cli/commands/assist-checkpoints.ts`

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                              | Status |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-FILES-001        | GIVEN companies written in a file of their own, with comments, WHEN a VAT number is added, THEN that file holds it with its comments, and the root file is byte for byte the same                                      | ✅     |
| CLI-OP-FILES-002        | GIVEN an app in many files, WHEN a choice is added, a word is renamed, a rule is set, an automation is rescheduled and a page is removed, THEN each is done and the app starts                                         | ✅     |
| CLI-OP-FILES-003        | GIVEN a list written in a file inside another file, WHEN a detail is added to its kind of thing, THEN the innermost file holds the new column                                                                          | ✅     |
| CLI-OP-FILES-004        | GIVEN a change that reaches two files, one of them a link to elsewhere, WHEN it is made, THEN it is refused and both files are byte for byte what they were                                                            | ✅     |
| CLI-OP-FILES-005        | GIVEN a record sheet written once and used by two pages, WHEN a detail is added, THEN the file holds it once and both pages show it                                                                                    | ✅     |
| CLI-OP-FILES-006        | GIVEN a content written once and used by two pages, WHEN a number is asked at the top of one of them, THEN nothing is written and the answer names the other page                                                      | ✅     |
| CLI-OP-FILES-007        | GIVEN a design written in a file of its own, WHEN the colour of the app is changed, THEN it is done, in that file, and the app starts with that colour                                                                 | ✅     |
| CLI-OP-FILES-008        | GIVEN a kind of thing kept outside the project folder, or reached through a link to elsewhere, WHEN it is changed, THEN it is refused, nothing is written, and the answer names the file and what can still be asked   | ✅     |
| CLI-OP-FILES-010        | GIVEN three requests made on an app in many files, WHEN the person goes back to before the first, THEN every file is byte for byte what it was then, and the card counts no record as lost                             | ✅     |
| CLI-OP-FILES-011        | GIVEN a request made on an app in many files, WHEN the window is closed, opened again and the person goes back to before it, THEN every file is byte for byte what it was                                              | ✅     |
| CLI-OP-FILES-014        | GIVEN an app in many files, WHEN a kind of thing, its page and an automation are added, THEN each has a file of its own under its key, the root file gains one line for each and keeps every other, and the app starts | ✅     |
| CLI-OP-FILES-015        | GIVEN an app written in one file, with comments, WHEN a kind of thing is added, THEN it has a file of its own, the root file keeps every line it had, and the app starts                                               | ✅     |
| CLI-OP-FILES-016        | GIVEN an app whose kinds of thing are all in one other file, WHEN one is added, THEN it has a file of its own, that list names it, and what the list held is unchanged                                                 | ✅     |
| CLI-OP-FILES-017        | GIVEN a kind of thing added by a request, WHEN the person goes back to before it, THEN its file is gone, and every other file is byte for byte what it was                                                             | ✅     |
| CLI-OP-FILES-018        | GIVEN a page with a piece of its own and a piece another page uses, WHEN it is removed, THEN its file and its own piece are gone and the shared piece stays, and going back gives every file back byte for byte        | ✅     |
| CLI-OP-FILES-019        | GIVEN a file the app does not use where a new kind of thing would be written, WHEN that kind is added, THEN that file is byte for byte the same and the new one has a file beside it                                   | ✅     |
| CLI-OP-FILES-020        | GIVEN an app in many files, WHEN a word is renamed, THEN every file keeps its name and its place                                                                                                                       | ✅     |
| CLI-OP-FILES-021        | GIVEN an app with no design, WHEN its colour is changed, THEN the design has a file of its own, the root file names it, and the app starts with that colour                                                            | ✅     |
| CLI-OP-FILES-022        | GIVEN a kind of thing added by a request and a file the person put in the folder herself, WHEN she goes back to before the request, THEN the first file is gone and hers is still there                                | ✅     |
| CLI-OP-FILES-REGRESSION | A detail, a rename and the colour on an app in many files, and a going back, every file compared byte for byte                                                                                                         | ✅     |

Withdrawn ([DEC-2174](../../decisions.md)): `CLI-OP-FILES-009`, `-012`, `-013`. The ids are not used again.
