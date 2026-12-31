# Keep Changing My App After the First Day

> **Feature Area**: App changes - what the edit operations reach after a first request (`change`, `remove`, and the new words of `add_field`, `add_page`, `set_access` and `add_automation`)
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-coverage.spec.ts`
> **Decisions**: DEC-1966, DEC-1968, DEC-1972 in [decisions.md](../../decisions.md)
> **Companion Stories**: [change my app by saying what I need](edit-operations.md) (`US-AI-EDIT-OPERATIONS`), [records never open to more people without me](edit-operations-consent.md) (`US-AI-EDIT-OPERATIONS-CONSENT`)

## Context

The operations make a first app well: kinds of thing, details, pages, rules, an automation, a
figure. A person using their app every day then asks for something else: make the email unique,
start every project at "To do", remove the detail nobody fills, show only the late tasks, let each
salesperson see only their deals, wait two days before the email, make the app green. Each of these
must be one call the smallest model can make, within the same short list of tools, and anything no
operation reaches yet must be said plainly, never guessed.

---

## US-AI-EDIT-OPERATIONS-COVERAGE: Keep changing my app after the first day

**As a** business owner,
**I want to** correct, restrict, remove and refine what my app already has by saying it,
**so that** my app keeps following my business without anyone opening its files.

**Status**: `[x]` Complete

### `change`: one setting of something the app has

One call sets one setting of a detail (`required`, `unique`, `default`, `choices`, `kind`), a page
(`title`, `details`, `sort`, `who`), an automation (`on`, `schedule`, `subject`, `message`) or the
app (`colour`, `add-role`). A setting the part does not take is refused with the ones it takes and a
call that fits. A change that would lose a value asks the person first, with the number of records.

### `remove`: take something out

One call removes a detail, a kind of thing, a page or an automation. Nothing any record holds is lost
without the person's yes; a name two parts share is never guessed; a kind of thing another one links
to is removed only once that link is.

### New words for the operations the app already has

- Details: a status that starts every record at its first option, a rating, a time, a duration,
  rich text, a file or files kept privately, when a record was added or changed, who added it, and a
  number given in order.
- Pages: a list, board or calendar of only the records meeting conditions, placed on a page the
  app has or on a new one. A page asked for that the app already has, the same pattern over the same
  kind of thing for the same people with no condition, is not made twice: the answer is done, with
  the address of the page already there, and nothing is written. A condition, a page to place it
  on, another layout detail or another audience still makes a new page.
- Access: a rule kept to the records meeting conditions, "me" making it each person's own records.
- Automations: a wait before the action, and an automation run by hand.
- Conditions: "me" and "this month", besides "today". "This week" and "this year" are refused for
  now, naming the words a page reads.
- The app's colour: a `#rrggbb` value, or a colour word from a closed list, the app choosing a shade
  of it that carries text.

### What no operation reaches yet

A setting the app has but no operation sets is refused as out of reach, naming the manual page a
developer reads; the assistant tells the person it cannot do it from here yet, and that nothing was
changed. So is an automation asked to send somewhere no operation reaches yet, such as a Slack
channel; something an automation does nowhere is still refused as a call that does not fit.

### Every refusal hands the next step

The smallest model repeats what it last read, so an answer that refuses a call says what to send
instead. A call missing what it needs names it and the words it takes. A kind of thing the app does
not have is answered with the ones it has, for the same thing in other words; only a list page of
it hands the call that adds it, since every other operation acts on something the person believes is
already there. A name the app has nowhere is answered with the app's details. A search that finds
nothing names a list of some records, a new detail, and a new kind of thing. A list sent as text
holding the list, and yes or no written as text, are read as what they say. A condition that is not a
list is answered with one built from the app's own details, and a sign-in page asked for says that
sign-in is already on. An example in a refusal fits the setting asked for. Every answer can be read to
the person as it is: nothing in it tells the assistant what to say. A rule asked for people the app
does not know as a role offers to keep each person to the records they hold. A remembered rule says
the app does not enforce it, and a detail asked for twice points at what can be set on it. An
automation sending to Slack is out of reach wherever the call says so, and the answer never invites
something else in its place.

### Acceptance Criteria

| Spec ID    | Criterion                                                                                                                                                                                                                                                                                                                                                        | Status |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-116 | GIVEN customers with an email, WHEN the email is made unique, THEN the app starts, a member records a customer, and a second customer with the same email is refused while one with another email is recorded                                                                                                                                                    | ✅     |
| CLI-OP-117 | GIVEN two customers already sharing an email, WHEN the email is made unique, THEN it is refused, the summary counting the records that share it, and nothing is written                                                                                                                                                                                          | ✅     |
| CLI-OP-204 | GIVEN two customers recorded without an email and one with, WHEN the email is made required, THEN it is refused as the database would refuse it, counting the two, and nothing is written                                                                                                                                                                        | ✅     |
| CLI-OP-118 | GIVEN projects with a status choice, WHEN new projects are to start at "Brief", THEN a member records a project without a status and reads back "Brief"                                                                                                                                                                                                          | ✅     |
| CLI-OP-119 | GIVEN tasks, one of them "Doing", WHEN the status choices become "To do" and "Done", THEN the person is asked first, counting the one task that holds "Doing", and nothing is written                                                                                                                                                                            | ✅     |
| CLI-OP-120 | GIVEN invoices, WHEN a detail is given a setting only a page or the app takes, THEN it is refused, nothing written, the summary naming the settings a detail takes and showing a call that fits                                                                                                                                                                  | ✅     |
| CLI-OP-121 | GIVEN an invoices page showing the reference and the amount, WHEN it is to show the reference, the due date and the amount, THEN a member opening it reads those three headings in that order                                                                                                                                                                    | ✅     |
| CLI-OP-122 | GIVEN an automation emailing each customer when an order is added, WHEN it is turned off, THEN an order a member records sends no email, where it did before                                                                                                                                                                                                     | ✅     |
| CLI-OP-123 | GIVEN an app with no colour of its own, WHEN its main colour is set to a green, THEN a visitor's page is drawn with that colour as its main colour                                                                                                                                                                                                               | ✅     |
| CLI-OP-124 | GIVEN employees and only the built-in roles, WHEN the salary is given to managers, THEN the refusal shows the call adding the role; once that call is done, giving the salary to managers is done and the app starts                                                                                                                                             | ✅     |
| CLI-OP-125 | GIVEN invoices with statuses recorded, WHEN the status becomes a yes-no, THEN the person is asked first, counting the invoices whose status would be lost, and nothing is written                                                                                                                                                                                | ✅     |
| CLI-OP-126 | GIVEN invoices with a purchase order no invoice holds, WHEN the purchase order is removed, THEN it is done without asking, the app starts, and a member records an invoice and reads it back without it                                                                                                                                                          | ✅     |
| CLI-OP-127 | GIVEN invoices, two of them with a purchase order, WHEN the purchase order is removed, THEN the person is asked first, counting the two invoices, and nothing is written                                                                                                                                                                                         | ✅     |
| CLI-OP-128 | GIVEN invoices linked to their client, WHEN clients are removed, THEN it is refused, nothing written, the summary showing the call that removes the invoices' link to clients first                                                                                                                                                                              | ✅     |
| CLI-OP-129 | GIVEN invoices and a page called Invoices, WHEN that name is removed, THEN the name the page and the kind of thing share is refused, naming both and showing the call by the page's address alone; that call removes the page, and the invoices are still recorded                                                                                               | ✅     |
| CLI-OP-130 | GIVEN an automation just added, WHEN it is removed, THEN it is done, the configuration validates, and another automation under its name, refused before, is now added                                                                                                                                                                                            | ✅     |
| CLI-OP-131 | GIVEN projects, WHEN a rating, a start time, a duration and rich-text notes are added, THEN each is done, and a member records a project with all four and reads them back                                                                                                                                                                                       | ✅     |
| CLI-OP-132 | GIVEN projects, WHEN when each was added and who added it are added, THEN a member records a project and reads back today's date and their own account, without having typed either                                                                                                                                                                              | ✅     |
| CLI-OP-133 | GIVEN projects, WHEN a status of Brief, In review and Delivered is added, THEN its first option is where each new project starts: a member records a project without a stage and reads back "Brief"                                                                                                                                                              | ✅     |
| CLI-OP-134 | GIVEN clients, WHEN a signed contract file is added to them, THEN it is done, the summary saying files are kept privately, the configuration validates, the app starts, and a member records a client and reads the detail back                                                                                                                                  | ✅     |
| CLI-OP-135 | GIVEN tasks with a due date and a status, WHEN a page of the late tasks is added, THEN a member opening it sees the task past due and not done, and neither the task done nor the task due later                                                                                                                                                                 | ✅     |
| CLI-OP-136 | GIVEN an invoices page, WHEN a list of the clients is placed on it, THEN no new page is made, and a member opening the invoices page sees the clients beside the invoices                                                                                                                                                                                        | ✅     |
| CLI-OP-137 | GIVEN deals with an owner, WHEN a page of "my deals" is added, THEN each member opening it sees the deals they own and not the other member's                                                                                                                                                                                                                    | ✅     |
| CLI-OP-138 | GIVEN deals with an owner, WHEN members may see only the deals they own, THEN a member reads their own deal and the other member's deal answers not found                                                                                                                                                                                                        | ✅     |
| CLI-OP-139 | GIVEN deals won this month and last month, WHEN the total won this month is asked for, THEN a member opening the Dashboard sees the total of this month's won deals only                                                                                                                                                                                         | ✅     |
| CLI-OP-140 | GIVEN orders with a status, WHEN the customer is to be emailed two days after the order becomes Delivered, THEN it is done, the summary saying two days after, the configuration validates, and the same call again changes nothing                                                                                                                              | ✅     |
| CLI-OP-141 | GIVEN orders with a status, WHEN an automation run by hand is to mark every new order shipped, THEN it is done, the summary saying where it is run from, and the configuration validates                                                                                                                                                                         | ✅     |
| CLI-OP-142 | GIVEN an app with sign-in, WHEN two-factor sign-in is to be required, THEN it is refused as out of reach, nothing written, the summary saying an assistant cannot set it yet and naming the manual page                                                                                                                                                          | ✅     |
| CLI-OP-143 | GIVEN an app with no colour of its own, WHEN its colour is set to the word "green", THEN it is done and a visitor's page is drawn with a shade of green the app chose; a colour word outside the list is refused, naming the words it takes, and nothing is written                                                                                              | ✅     |
| CLI-OP-144 | GIVEN suppliers that already have their list page, WHEN a list page of the suppliers is asked for again, THEN it is done, nothing written, the answer giving that page's address; a page of only the suppliers meeting a condition is still added                                                                                                                | ✅     |
| CLI-OP-145 | GIVEN deals with a stage, WHEN an automation is to post to Slack or Teams, however worded, THEN it is refused as out of reach, nothing written, naming a manual page the app serves; something no automation does is refused as a call that does not fit                                                                                                         | ✅     |
| CLI-OP-146 | GIVEN deals with a stage, WHEN an automation is to email "the sales channel on Slack", or names Slack only inside what it does, THEN it is refused as out of reach and nothing is written, the summary saying nothing was changed and not to offer something else in its place, without mentioning the app's files; an email to a written address is still added | ✅     |
| CLI-OP-147 | GIVEN clients and invoices, WHEN a detail of clients is asked for with its kind given under another word, THEN it is refused and nothing is written, the summary naming the kind of detail as missing, the kinds it takes, and that the word sent goes there; a change with no setting names the setting as missing                                              | ✅     |
| CLI-OP-148 | GIVEN clients and invoices, WHEN a list page of the suppliers is asked for, THEN it is refused and nothing is written, the summary naming the kinds of thing the app has and the call that adds suppliers; once that call is made, the same page is added                                                                                                        | ✅     |
| CLI-OP-149 | GIVEN invoices with a purchase order, WHEN "bon de commande" is to be removed, THEN it is refused and nothing is written, the suggestions naming the purchase order among the details of invoices; the same holds for a setting changed on a name the app has nowhere                                                                                            | ✅     |
| CLI-OP-150 | GIVEN tasks with a due date and a status, WHEN "late tasks" is searched for, THEN nothing is found, the summary naming the tasks' details and both ways on: a list page of only some tasks, or a new detail                                                                                                                                                      | ✅     |
| CLI-OP-151 | GIVEN deals with an owner and the built-in roles, WHEN who may see the deals is said as "salesperson", as roles with none named, or as "member", THEN each is refused and nothing is written; the first two name the call keeping each person to the deals they own, the third the call for the member role                                                      | ✅     |
| CLI-OP-152 | GIVEN customers, WHEN the rule "no two customers share an email" is remembered, THEN it is done, and the summary says the app does not enforce it and names the operations that would                                                                                                                                                                            | ✅     |
| CLI-OP-153 | GIVEN projects with a status, WHEN a status is added to projects again, THEN it is refused as already there and nothing is written, the summary naming the settings that change sets on it                                                                                                                                                                       | ✅     |
| CLI-OP-154 | GIVEN projects with a title and a status, WHEN a default the status does not offer is asked of projects themselves, THEN it is refused and nothing is written, the example call naming the status with that setting, never the title; a value the status offers is set on it                                                                                     | ✅     |
| CLI-OP-155 | GIVEN deals, WHEN who may see "affaires" or a detail of them is asked for, THEN each is refused and nothing is written, the summary naming Deals and no ready call adding a new kind of thing; a list page of something new still hands that call                                                                                                                | ✅     |
| CLI-OP-156 | GIVEN clients and invoices, WHEN "suppliers" is searched for, THEN nothing is found, and the summary names add_entities as the way to keep track of a new kind of thing                                                                                                                                                                                          | ✅     |
| CLI-OP-157 | GIVEN clients and invoices, WHEN suppliers are added with the list of new kinds of thing sent as text holding that list, THEN it is done as if the list had been sent                                                                                                                                                                                            | ✅     |
| CLI-OP-158 | GIVEN clients with an email, WHEN the email is made unique with "true" written as text, THEN it is done as if yes had been sent                                                                                                                                                                                                                                  | ✅     |
| CLI-OP-159 | GIVEN tasks with a due date and a status, WHEN a list of only some tasks is asked for with the condition written as a sentence naming no detail, THEN it is refused and nothing is written, the summary showing one condition built from the tasks' own details, as a list                                                                                       | ✅     |
| CLI-OP-160 | GIVEN deals with an owner, WHEN who may see the deals is said as "salesperson" with a condition that is a sentence naming no detail, THEN it is refused and nothing is written, the summary naming the call keeping each person to the deals they own                                                                                                            | ✅     |
| CLI-OP-161 | GIVEN deals, WHEN a setting is changed on a detail "in" clients, THEN it is refused and nothing is written, the summary naming Deals                                                                                                                                                                                                                             | ✅     |
| CLI-OP-162 | GIVEN clients and invoices with sign-in on, WHEN a sign-in page is asked for, THEN nothing is written and the summary says sign-in is already on                                                                                                                                                                                                                 | ✅     |
| CLI-OP-163 | GIVEN deals, WHEN an automation is to post to Slack, THEN it is refused as out of reach, and the summary can be read to the person as it is: nothing in it tells the assistant what to say, and it says nothing else was made in its place                                                                                                                       | ✅     |
| CLI-OP-189 | GIVEN sign-in on at /login, WHEN a form of clients titled Login is added, THEN the form takes another address and the sign-in page keeps /login                                                                                                                                                                                                                  | ✅     |

### Implementation References

- The arguments: `ChangeArgumentsSchema` and `RemoveArgumentsSchema` in
  `src/domain/models/api/config/edit-operation-arguments.ts`, the settings in
  `src/domain/models/api/config/edit-operation-vocabulary.ts` (`CHANGE_SETTINGS`), the refusal
  `out-of-reach` in `src/domain/models/api/config/edit-operation-result.ts`.
- The operation table `src/domain/models/api/config/edit-operations.ts`: every listed form stays
  within 4,096 bytes (`CLI-MCP-WRITE-037`, `CLI-MCP-WRITE-038`).
