# What I Asked For Is There When I Look

> **Feature Area**: App changes - where a change shows, and whether a condition finds what it says
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-seen.spec.ts`
> **Decisions**: DEC-2173 in [decisions.md](../../decisions.md)
> **Companion Stories**: [keep changing my app after the first day](edit-operations-coverage.md) (`US-AI-EDIT-OPERATIONS-COVERAGE`), [change my app by saying what I need](edit-operations.md) (`US-AI-EDIT-OPERATIONS`)

## Context

A change can be right in the file and nowhere on the screen: a detail on no page, a page in no menu, a
menu line that opens nothing, a list that finds no record because a day was written as text.

---

## US-AI-EDIT-OPERATIONS-SEEN: What I asked for is there when I look

**As a** business owner,
**I want to** see on my screens what I asked for,
**so that** "done" means done, and what is left is told to me.

**Status**: `[x]` Complete

### Where it shows

A new detail joins the lists, sheets and forms that name the details of its kind one by one. A new
page has a line in the menu, a title and the frame of the others. A removed page takes its line with
it. What a visitor can open is never widened, and the answer says so.

### What it finds

A condition reads a worked out detail as what it gives, a number as a number, and a day the same way
on a page and in an automation. A yes or no added to the app starts at "no" on the records already
there; for one with no starting value, the answer says that the records nobody answered are left out.

### Implementation References

- Pages: `src/domain/models/app/edit-operation-screen-plan-service.ts`
- Conditions: `src/domain/models/app/edit-operation-condition-service.ts`
- Automations: `src/domain/models/app/edit-operation-automation-plan-service.ts`

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                                                   | Status |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-SEEN-001        | GIVEN companies with a list naming its columns, a record sheet and a form, WHEN a VAT number is added, THEN all three show it, and the answer names them                                                                                                                                                                    | ✅     |
| CLI-OP-SEEN-002        | GIVEN a page any visitor can open that lists companies, WHEN a VAT number is added, THEN that page does not show it and the answer says so                                                                                                                                                                                  | ✅     |
| CLI-OP-SEEN-003        | GIVEN a menu with a line to the calls page, WHEN that page is removed, THEN the line is gone, every other line is there, and a group left empty is gone too                                                                                                                                                                 | ✅     |
| CLI-OP-SEEN-004        | GIVEN a link on another page that leads to the calls page, WHEN the calls page is removed, THEN the answer names the page that holds the link                                                                                                                                                                               | ✅     |
| CLI-OP-SEEN-005        | GIVEN an app whose pages share a frame with a menu, WHEN a list of late tasks is added, THEN it is opened from the menu, has its title in the frame, and shows the columns of the app’s own list of tasks                                                                                                                   | ✅     |
| CLI-OP-SEEN-006        | GIVEN a page that repeats the stages of a deal in a menu of choices, WHEN a stage is added, THEN that menu offers it                                                                                                                                                                                                        | ✅     |
| CLI-OP-SEEN-007        | GIVEN a status that changes only by buttons, WHEN a choice is added to it, THEN the answer says that no page lets anyone choose it yet                                                                                                                                                                                      | ✅     |
| CLI-OP-SEEN-008        | GIVEN a last contact date the app works out, WHEN a list of contacts not spoken to since 30 days ago is added, THEN it shows the one contacted 40 days ago and not the one of last week                                                                                                                                     | ✅     |
| CLI-OP-SEEN-009        | GIVEN people whose amount still due the app works out, 1200, 800 and nothing, WHEN a list of those with more than 1000 still due is added, THEN it shows the first alone                                                                                                                                                    | ✅     |
| CLI-OP-SEEN-010        | GIVEN four people the app already holds, WHEN a yes or no is added to them, one is ticked, and a list of those where it is "no" is added, THEN it shows the three others                                                                                                                                                    | ✅     |
| CLI-OP-SEEN-011        | GIVEN a yes or no the app works out, WHEN a list of the records where it is "non" is added, THEN it shows those records and only those                                                                                                                                                                                      | ✅     |
| CLI-OP-SEEN-012        | GIVEN tasks due yesterday, in two days and in twenty days, WHEN a list of what is due in the "next 7 days" is added, THEN it shows the second alone                                                                                                                                                                         | ✅     |
| CLI-OP-SEEN-013        | GIVEN a deal added today and one a month ago, WHEN an email of the deals added in the "last 7 days" runs on its schedule, THEN one email leaves, about the first                                                                                                                                                            | ✅     |
| CLI-OP-SEEN-014        | GIVEN a post planned today at 15:00 and one tomorrow, WHEN an email of the posts planned "today" runs on its schedule, THEN one email leaves, about the first                                                                                                                                                               | ✅     |
| CLI-OP-SEEN-015        | GIVEN a deal due to close in two days and one today, WHEN an email of those due "in 2 days" runs on its schedule, THEN one email leaves, about the first                                                                                                                                                                    | ✅     |
| CLI-OP-SEEN-016        | GIVEN an automation asked for "0 9 * * 1-5", WHEN it is added, THEN it is done and runs on those days; and each schedule named by a refusal is itself accepted                                                                                                                                                              | ✅     |
| CLI-OP-SEEN-017        | GIVEN an app whose owner has an account, WHEN an email is to go to "me", THEN it goes to the owner’s address and the answer says that it goes to her; with no account yet, it is refused saying to make the owner’s account or give an address                                                                              | ✅     |
| CLI-OP-SEEN-018        | GIVEN a kind of thing shown by a list and by a page of one record, WHEN any operation on it is done, THEN the address offered opens a page                                                                                                                                                                                  | ✅     |
| CLI-OP-SEEN-019        | GIVEN choices sent as a list written in text, WHEN they are set, THEN they are set as the list they hold                                                                                                                                                                                                                    | ✅     |
| CLI-OP-SEEN-020        | GIVEN the list of tools a model receives, WHEN it is read, THEN every argument has its type                                                                                                                                                                                                                                 | ✅     |
| CLI-OP-SEEN-021        | GIVEN a model that writes its call as text, WHEN the request ends, THEN the person never reads that call                                                                                                                                                                                                                    | ✅     |
| CLI-OP-SEEN-022        | GIVEN a list, a menu of choices and a button that name a choice, WHEN that choice is written with other capitals, THEN each names it as it is now written, and the list shows the same record                                                                                                                               | ✅     |
| CLI-OP-SEEN-023        | GIVEN tasks with a due date, WHEN a list is asked for on a day that cannot be read, THEN it is refused with the ways a day is said, and no other condition than the one asked for is offered as an example                                                                                                                  | ✅     |
| CLI-OP-SEEN-024        | GIVEN people who owe 1200, 800 and nothing, WHEN a list is asked for with "greater than", "more than" or "less than" 1000, as a condition or in a sentence, THEN it shows the ones it says                                                                                                                                  | ✅     |
| CLI-OP-SEEN-025        | GIVEN a model that ends with no word, or that is still looking when its calls are used up, WHEN the request ends, THEN the person reads that it stopped before the end, and what was added or that nothing changed                                                                                                          | ✅     |
| CLI-OP-SEEN-026        | GIVEN a request that gives no address, WHEN the AI would send an email to one that no account has, THEN nothing is added and the AI is told to ask for the address; an address the person wrote is taken                                                                                                                    | ✅     |
| CLI-OP-SEEN-027        | GIVEN two people, one of whom was called, WHEN a list of the people whose calls are empty is added, THEN it shows the one never called, and a list of those whose calls are not empty shows the other                                                                                                                       | ✅     |
| CLI-OP-SEEN-028        | GIVEN people whose last news is 40, 7, 5 and 3 days old, WHEN a list is asked for before "1 month ago" or "il y a 2 semaines", THEN the answer says the days it counted, and the page shows the first alone                                                                                                                 | ✅     |
| CLI-OP-SEEN-029        | GIVEN deals each followed by someone who has an account, WHEN an email about the ready ones is to go to "Followed by", THEN one email leaves, to the address of that person’s account                                                                                                                                       | ✅     |
| CLI-OP-SEEN-030        | GIVEN a yes or no with no starting value, two people at yes, one at no and one nobody answered, WHEN a list of those at "no" is added, THEN it shows the third alone, and the answer says that the people nobody answered are not in it                                                                                     | ✅     |
| CLI-OP-SEEN-031        | GIVEN an automation asked for each person added with more than 1000 billed, WHEN people billed 900 then 1200 are added, THEN it runs for the second alone                                                                                                                                                                   | ✅     |
| CLI-OP-SEEN-032        | GIVEN companies whose city went with the person's yes and their list open in the running app, WHEN she goes back to before the city went, THEN the open list shows each city again without her reloading it                                                                                                                 | ✅     |
| CLI-OP-SEEN-033        | GIVEN clients to write to, one of whom has no email, WHEN an email to their email runs on its schedule, THEN the others are told, and the answer says that it goes to those who have one                                                                                                                                    | ✅     |
| CLI-OP-SEEN-REGRESSION | A detail seen on its list, sheet and form, a page opened from the menu then removed with its line, and a condition on a worked out date, on one app                                                                                                                                                                         | ✅     |
| CLI-OP-SEEN-035        | GIVEN people called 40, 5 and 3 days ago and posts closed 40 and 5 days ago, WHEN a list or an email is asked for those "more than", "at least", "less than" or "at most" 30 days ago, THEN it finds the ones it says, and a test such as `more-than` or `>` with "30 days ago" is refused, saying which test is longer ago | ✅     |
