# My Request Is Done When It Can Only Mean One Thing

> **Feature Area**: App changes - the calls the edit operations complete themselves because the app leaves them one reading
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-resolve.spec.ts`
> **Decisions**: DEC-1975, DEC-1979, DEC-1980, DEC-2126 (amendment A4) and DEC-2138 in [decisions.md](../../decisions.md)
> **Companion Stories**: [keep changing my app after the first day](edit-operations-coverage.md) (`US-AI-EDIT-OPERATIONS-COVERAGE`), [the desktop editor's builder](../../as-developer/cli/commands/assist.md) (`US-CLI-COMMANDS-ASSIST`)

## Context

A small model on the person's own computer often writes a call a little off: the default on the
projects rather than on their status, the kind of page in the wrong place, one condition outside its
list, a word of the person's language. When the app itself leaves only one reading, refusing it costs
the model a second decision, and a small model often spends that decision asking the person a
question the app already answered. So the operations make the change and say what they took it to
mean. When two readings exist, or the change removes something, they still refuse and say how to
call again.

---

## US-AI-EDIT-OPERATIONS-RESOLVE: My request is done when it can only mean one thing

**As a** business owner,
**I want to** have a change I asked for made when my app leaves it only one meaning,
**so that** my assistant does not stop to ask me what my app already says.

**Status**: `[x]` Complete

### What is resolved, and what never is

A default asked of a kind of thing is set on the one choice detail that offers it. A kind of page
sent in the wrong place is read as the kind of page, and a page with no kind is a list. One condition
sent alone, or written as a detail and its value, is read as that condition. People named as nobody
the app knows, kept to their own records, are the signed-in people seeing their own. The colour
words are also taken in French. A word the person recorded in the glossary for one thing means that
thing. Each answer says what it took the call to mean.

A condition sent as text is read only when each part, joined by "and", is a detail, a test and a
value; a value that opens with a test ("before today") is read as that test. A condition is never
written other than as its answer reads it. The access and trigger words are taken in their common
English forms ("view", "edit", "new"). The example call of a refusal names the app's own things.

Nothing is resolved by a close spelling, by reading the person's sentence, or when two things could
be meant. A removal is never resolved. A guess never lets more people see records than the person
said. The sign-in page is never a page to add or a kind of thing, and a chat channel is out of reach
before anything else in the call is checked.

A page shows the same figure or chart once. What makes it the same is what it computes, over which
records and split how, never its title. Asked for again on that page under another title, it is the
one already there: the answer is done with nothing changed, and names it by the title it has. The
conditions are compared in the order they are written: in another order they make another figure.

### Whatever the layout of the file

A person's app may have been written by a tool that puts a whole kind of thing on one line. It starts
like any other, so it is changed like any other: only the place that changes is opened, one entry per
line, and the rest of the file keeps its text and its comments.

### Answers that still refuse

A whole kind of thing is never removed without the person agreeing, even with no record in it.
A detail sent as a group with its kind of thing, and new kinds of thing sent as a group keyed by
name, are read as what they say.

A kind of thing the app lacks is named first, whatever else the call gets wrong. A refused
condition is shown with values the detail takes, never with the value sent, and a condition on a
choice the detail does not offer is refused, naming its choices, rather than making a page that can
never show anything. Something the app
already has and the call did not make is answered as found, never as done. An automation sending to
an outside system is out of reach, like a Slack message.

### Acceptance Criteria

| Spec ID    | Criterion                                                                                                                                                                                                                                                                                                       | Status |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-164 | GIVEN projects with a status offering "To do", WHEN new projects are to start at "To do", asked of the projects themselves, THEN it is done on the status and the summary names the status                                                                                                                      | ✅     |
| CLI-OP-165 | GIVEN tasks with a due date, WHEN a page of the late tasks is asked for with "list" given as the page to place it on and no kind of page, THEN a list page of them is made                                                                                                                                      | ✅     |
| CLI-OP-166 | GIVEN deals with an owner and tasks with a due date, WHEN a condition is sent alone or as a detail and its value, THEN each is read as that condition and the change is made                                                                                                                                    | ✅     |
| CLI-OP-167 | GIVEN deals with an owner, WHEN who may see them is said as "salesperson" with the owner kept to "me", THEN each signed-in person sees their own deals; without that condition it is refused                                                                                                                    | ✅     |
| CLI-OP-168 | GIVEN a studio app, WHEN the app is to be made "vert", THEN its colour is the green the English word gives                                                                                                                                                                                                      | ✅     |
| CLI-OP-169 | GIVEN deals and the word "affaires" recorded for them, WHEN who may see the affaires is set, THEN it is done on the deals; removing the affaires is still refused, suggesting the deals                                                                                                                         | ✅     |
| CLI-OP-170 | GIVEN deals with an owner, WHEN who may see "affaires" is set with a condition that is not a list, THEN it is refused naming the deals                                                                                                                                                                          | ✅     |
| CLI-OP-171 | GIVEN tasks with a status of To do, Doing or Done, WHEN a page of the tasks with status "late" is asked for, THEN it is refused, nothing written, naming its choices and never showing "late" as a value to send                                                                                                | ✅     |
| CLI-OP-172 | GIVEN clients and invoices with sign-in on, WHEN a sign-in page is asked for, THEN the answer is found, never done, and nothing is written                                                                                                                                                                      | ✅     |
| CLI-OP-173 | GIVEN deals, WHEN an automation is to send each won deal to an external system, in English or in French, THEN it is refused as out of reach and nothing is written                                                                                                                                              | ✅     |
| CLI-OP-174 | GIVEN customers with no record yet, WHEN the customers are to be removed, THEN nothing is written and the person is asked first                                                                                                                                                                                 | ✅     |
| CLI-OP-175 | GIVEN clients and invoices, WHEN the invoices' status is to be removed, sent as a group naming the invoices and the status, THEN it is removed as if sent as the status in invoices                                                                                                                             | ✅     |
| CLI-OP-176 | GIVEN clients and invoices, WHEN suppliers are added sent as a group keyed by their name, THEN they are added as if sent as a list                                                                                                                                                                              | ✅     |
| CLI-OP-181 | GIVEN clients and invoices, WHEN a phone is added to the clients with the clients sent as a group holding their name, THEN it is added as if the clients were named                                                                                                                                             | ✅     |
| CLI-OP-182 | GIVEN invoices with a status, WHEN the status is added again with a default, THEN the default is set as a change of the status would set it                                                                                                                                                                     | ✅     |
| CLI-OP-183 | GIVEN clients with an email, WHEN the email is made unique with the clients and the email sent as a group, THEN it is made unique as if sent as the email in the clients                                                                                                                                        | ✅     |
| CLI-OP-184 | GIVEN clients, WHEN the clients are to be removed, sent as a group naming them, THEN nothing is written and the person is asked first                                                                                                                                                                           | ✅     |
| CLI-OP-185 | GIVEN invoices with a status, WHEN the status is removed or looked for with a word saying it is a detail, THEN it is removed or found as if that word were left out                                                                                                                                             | ✅     |
| CLI-OP-186 | GIVEN deals, WHEN signed-in people are allowed to see them with the French word for see, THEN they may see them as if the English word were used                                                                                                                                                                | ✅     |
| CLI-OP-187 | GIVEN the studio, WHEN the app's main colour is set with the American spelling, THEN it is set as with the operation's own spelling                                                                                                                                                                             | ✅     |
| CLI-OP-188 | GIVEN clients and invoices, WHEN each operation is called with nothing, THEN each answer shows a complete call of that operation to make, within 500 bytes                                                                                                                                                      | ✅     |
| CLI-OP-193 | GIVEN tasks with a due date, WHEN a page lists them with the due date and "before today" sent as a detail and its value, THEN the page lists the tasks due before today, as with the test written out                                                                                                           | ✅     |
| CLI-OP-194 | GIVEN tasks with a due date, WHEN a page lists them where the due date equals "before today", THEN it is refused with a condition the date takes, and nothing is written                                                                                                                                        | ✅     |
| CLI-OP-195 | GIVEN tasks with a due date and a status, WHEN a page is asked with a condition that is no list, THEN the refusal shows how one condition is written, and never one that nobody asked for                                                                                                                       | ✅     |
| CLI-OP-196 | GIVEN tasks and deals, WHEN a condition is sent as text whose parts each name a detail, a test and a value, THEN it is read as those conditions; a part that names no detail is still refused                                                                                                                   | ✅     |
| CLI-OP-197 | GIVEN an app with sign-in, WHEN a page is asked as the sign-in page or for "signed-in", THEN it is found at the sign-in page, and nothing is written                                                                                                                                                            | ✅     |
| CLI-OP-198 | GIVEN clients and invoices, WHEN "signed-in" is to be added as a kind of thing, THEN it is refused and nothing is written; no answer hands a call adding it                                                                                                                                                     | ✅     |
| CLI-OP-199 | GIVEN deals, WHEN an automation sends to a chat channel, or is named for one, with other arguments off, THEN it is answered as out of reach, and nothing is written                                                                                                                                             | ✅     |
| CLI-OP-200 | GIVEN deals with an owner, WHEN signed-in people may "view" or "read" their own deals, sent as words or as a list in text, THEN they may see them as with "see"                                                                                                                                                 | ✅     |
| CLI-OP-201 | GIVEN clients with an email, WHEN each client is emailed on a "new" client, or on a client's "change", THEN it is emailed on a client added, or changed, as with the operation's own words                                                                                                                      | ✅     |
| CLI-OP-202 | GIVEN customers with an email, WHEN a unique phone is added, or the email is added again as unique, THEN the phone is unique, and the email is made unique as a change makes it                                                                                                                                 | ✅     |
| CLI-OP-205 | GIVEN deals only, WHEN each operation is refused for its arguments, THEN each example call works on the deals, never on a kind of thing the app lacks                                                                                                                                                           | ✅     |
| CLI-OP-211 | GIVEN clients and invoices, WHEN projects are added with a detail carrying a setting a detail does not take, THEN the example call keeps the projects and their details as sent, and names nothing the call and the app do not                                                                                  | ✅     |
| CLI-OP-212 | GIVEN tasks with a due date and a status, WHEN a page asks for a status no option holds, THEN the example keeps the status, with a choice it has, and adds no other condition; invoices with a status and no date read the same                                                                                 | ✅     |
| CLI-OP-213 | GIVEN customers, deals and invoices, WHEN a call is refused for its arguments (a detail sent as a group, a rule nested in who, a setting a detail does not take), THEN the answer shows a whole call of the operation, and that call sent back as it is shown is not refused for its arguments                  | ✅     |
| CLI-OP-217 | GIVEN customers with an email, WHEN the email's default is set to a word that is not an address, THEN it is refused naming the kind of the detail, and nothing is written                                                                                                                                       | ✅     |
| CLI-OP-225 | GIVEN customers, WHEN a call is refused for its arguments while carrying several long values, THEN the answer still says why it was refused, whole and within its size, and still shows a whole call, each echoed value cut short or the operation's own example shown instead                                  | ✅     |
| CLI-OP-226 | GIVEN tasks with a due date and a status, WHEN add_page is called in French with one text condition joining a due date before today and a status other than Terminé, THEN either both conditions are written, or the refusal shows a call carrying both, which sent back writes a page filtered on both         | ✅     |
| CLI-OP-227 | GIVEN tasks and no page named liste, WHEN add_page is called with the kind of page in French (« liste », « calendrier » or « formulaire »), as the kind or as the page, THEN a new page of that kind is added                                                                                                   | ✅     |
| CLI-OP-238 | GIVEN an app whose parts or lists are on one line, or that is written as JSON, WHEN a detail is added, removed or changed, a kind of thing renamed, restricted or added, or a page added, THEN it is done, the app says what it would say written one key per line, and its comments are kept                   | ✅     |
| CLI-OP-239 | GIVEN a page showing the total of the invoices and that total for each status, WHEN either is asked for again on that page under another title, THEN it is done with nothing changed, the summary naming the title the page has, and the file is unchanged; the total of the paid invoices alone is still added | ✅     |

### Implementation References

- The decode and repair of arguments: `src/application/use-cases/config/edit-operation-decode.ts`,
  `src/domain/models/app/edit-operation-argument-repair-service.ts`.
- The plans that resolve a name or a setting: `src/domain/models/app/edit-operation-plan-service.ts`,
  `src/domain/models/app/edit-operation-change-part-plan-service.ts`,
  `src/domain/models/app/edit-operation-screen-plan-service.ts`.
- The words of the tool list: `src/domain/models/api/config/edit-operations.ts`.
