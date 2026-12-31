# CRM template — the behavioural contract

> **Feature Area**: Templates - CRM
> **Config**: `src/templates/crm/app.yaml` (+ `config/`, `library/`, `seed/`, `seed-fr/`), generated from `scripts/build/template-sources/overlays/crm/`
> **Method**: [`../README.md`](../README.md)
> **E2E Specs**: `specs/templates/crm/`, one file per story

---

## Overview

`sovrium init --template crm` gives a small business a customer list that a person who is not
technical can use the day she starts it: her contacts and their companies, the calls and the tasks
that go with them, her deals on a board, the requests from her website, and one page of figures. In
English and in French. This file says what such a person must be able to do with it.

Three rules run through every story:

- **Nothing is refused without need.** A name is enough for a contact, a company, a deal or an
  enquiry. A possible duplicate is pointed out and kept.
- **Nothing deletes or closes itself.** The app points out what waits, and a person decides.
- **A file is as good as typing.** What works on the demo works on lists brought in from another tool.

Each criterion asserts what this template sets up, never an engine feature on its own: that a board
keeps a drop or that a form writes a line is proven by the stories of the engine.

### The demo

The demo is a fictional company that fits solar panels on farm and workshop roofs. Its days are
counted from the day the demo is filled, so there is always something late, due today and coming next.

| Account      | Role        | What they do                                                          |
| ------------ | ----------- | --------------------------------------------------------------------- |
| `nora.quill` | `admin`     | everything, the bin included                                          |
| `tom.marsh`  | `member`    | sells: contacts, companies, calls, tasks, deals                       |
| `lena.duval` | `member`    | sells, with her own tasks and deals                                   |
| `omar.keane` | `assistant` | answers the phone: contacts, calls, tasks, enquiries, never an amount |
| `ruth.vance` | `viewer`    | reads, amounts included, and changes nothing                          |

It holds 6 companies, 6 contacts, 9 deals (6 in play, 1 won, 2 lost), 6 tasks (1 late, 2 due today
that nobody has taken, 2 coming, 1 done), 12 calls and meetings, 4 tags, and 6 enquiries of which 2
wait for an answer.

Nine deals is one more than [the rule on samples](../README.md#a-few-samples) gives a board of seven
stages. The ninth is a second lost deal, for the Figures page: with one, "Why deals were lost" would
show a single reason.

The lists "Maybe twice", "Three years without news" and "Do not contact" are empty in the demo, and
so is "Over three years old" among the enquiries. Each says so in a sentence, and a criterion that
reads one of them adds its own records.

### Figures the seed must produce

| Figure on the Figures page        | Value                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------- |
| Deals in play                     | 6: New 1, Survey booked 1, Design ready 1, Quote sent 2, Negotiating 1          |
| Likely value, in euros            | 183,785                                                                         |
| Won in the last 90 days, in euros | 55,200                                                                          |
| Deals won, of those closed        | 33%, 1 of 3                                                                     |
| Why deals were lost               | "Too expensive" once (Northgate Garage), "Could not be done" once (Upland Wool) |

---

## US-TEMPLATE-CRM-001: CRM

**As a** person who looks after customers and is no expert in software,
**I want to** keep the people, the calls and the deals of a small business in one place,
**so that** nothing I promised a customer is forgotten.

**Status**: `[x]` Complete
**Storyline** · **Spec**: `specs/templates/crm/crm.spec.ts`

The whole app in one walk, first in English, then in French, on the demo.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                  | Status |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-152 | the template validates, boots with its demo, and opens on Today for a salesperson and on Figures for a reader              | ✅     |
| APP-TEMPLATE-CRM-153 | in one working day a late task is done and its call logged, the next step joins the tasks, and the deal is won and counted | ✅     |
| APP-TEMPLATE-CRM-154 | the same call and next step are logged in French, and the contact page shows them in French                                | ✅     |
| APP-TEMPLATE-CRM-155 | every page of the app has its French title, with no raw key left on it                                                     | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/crm.spec.ts`
- **Config**: `src/templates/crm/app.yaml`

---

## US-TEMPLATE-CRM-002: Add a contact and their company

**As a** person who has just met someone new,
**I want to** add them with the company they work for,
**so that** I find both again when they call back.

**Status**: `[x]` Complete
**Core job 1** · **Spec**: `specs/templates/crm/add-a-contact-and-their-company.spec.ts`

From the contacts list to the page of the new person. A contact, a company and a deal each ask for a
name and for nothing else.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                 | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-156 | a contact added with the company they work for shows it on their page, and the company page lists them    | ✅     |
| APP-TEMPLATE-CRM-157 | a company that is not there yet is added from the contact form, and the new contact is tied to it         | ✅     |
| APP-TEMPLATE-CRM-158 | a name is enough to add a contact or a company, and a job title and an industry take any words            | ✅     |
| APP-TEMPLATE-CRM-159 | someone added twice by hand is kept and pointed out, and one press says they are not the same person      | ✅     |
| APP-TEMPLATE-CRM-208 | a website typed without https:// is kept as it was typed, and the company page links to its https address | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/add-a-contact-and-their-company.spec.ts`
- **Config**: `src/templates/crm/config/pages/contacts.yaml`, `src/templates/crm/config/pages/_contacts-record.yaml`, `src/templates/crm/config/automations/point-out-duplicate.yaml`, `src/templates/crm/config/tables/companies.yaml`, `src/templates/crm/config/pages/company.yaml`

---

## US-TEMPLATE-CRM-003: Find someone

**As a** person with a customer on the line,
**I want to** find them from whatever I know of them,
**so that** I do not ask who is calling.

**Status**: `[x]` Complete
**Core job 2** · **Spec**: `specs/templates/crm/find-someone.spec.ts`

From the search box of the contacts, from the search of the whole app, and from the page of a
company.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                          | Status |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-CRM-160 | a few letters of a name or of an email, or a few figures of a phone number, find the person among the contacts     | ✅     |
| APP-TEMPLATE-CRM-161 | the search of the whole app finds a person, their company and their deal from one word                             | ✅     |
| APP-TEMPLATE-CRM-162 | someone known only by their company is found on the page of that company, and the contacts list says to look there | ✅     |
| APP-TEMPLATE-CRM-163 | a person brought in from a file with neither email nor phone is found by name                                      | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/find-someone.spec.ts`
- **Config**: `src/templates/crm/config/pages/contacts.yaml`, `src/templates/crm/config/pages/company.yaml`

---

## US-TEMPLATE-CRM-004: Log a call

**As a** person who has just hung up,
**I want to** note who I spoke to and what was said,
**so that** the next one of us who calls knows where things stand.

**Status**: `[x]` Complete
**Core job 3** · **Spec**: `specs/templates/crm/log-a-call.spec.ts`

From the page of a person, from a task ticked off on Today, and from the menu.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                              | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-164 | a call logged from the page of a contact keeps who, when and what was said, and moves the day they were last contacted | ✅     |
| APP-TEMPLATE-CRM-165 | a call needs only the person, and takes the company of that person by itself                                           | ✅     |
| APP-TEMPLATE-CRM-166 | a next step written with the call becomes a task on the day given, and is for tomorrow when no day is given            | ✅     |
| APP-TEMPLATE-CRM-167 | done and logged from Today opens the call form on the person and the deal of the task, and ticks the task off          | ✅     |
| APP-TEMPLATE-CRM-168 | a call with a person brought in from a file is logged the same way                                                     | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/log-a-call.spec.ts`
- **Config**: `src/templates/crm/config/forms/log-call.yaml`, `src/templates/crm/config/automations/after-a-call.yaml`, `src/templates/crm/config/automations/next-step.yaml`

---

## US-TEMPLATE-CRM-005: Plan the next step

**As a** person who promised something,
**I want to** write down what comes next and when,
**so that** I am reminded on the day.

**Status**: `[x]` Complete
**Core job 4** · **Spec**: `specs/templates/crm/plan-the-next-step.spec.ts`

From the page of a person or of a deal, or from the tasks.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                               | Status |
| -------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-169 | a step planned from the page of a contact shows there, among the tasks, and on Today when its day comes | ✅     |
| APP-TEMPLATE-CRM-170 | a task may name any deal, even one that is closed                                                       | ✅     |
| APP-TEMPLATE-CRM-171 | a task given to a colleague is on the list of that colleague, who is told about it                      | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/plan-the-next-step.spec.ts`
- **Config**: `src/templates/crm/config/forms/plan-task.yaml`, `src/templates/crm/config/automations/task-given.yaml`

---

## US-TEMPLATE-CRM-006: See what is due today

**As a** person starting the day,
**I want to** see what is late and what is due,
**so that** I start with what matters.

**Status**: `[x]` Complete
**Core job 5** · **Spec**: `specs/templates/crm/see-what-is-due-today.spec.ts`

Today is the first page a salesperson sees. It reads her own work first, and the work of everyone on
request.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                        | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-172 | Today puts each task under late, due today or coming next, by its day                                            | ✅     |
| APP-TEMPLATE-CRM-173 | my own list holds my tasks and those nobody has taken, and the list of everyone holds the whole team             | ✅     |
| APP-TEMPLATE-CRM-174 | a task marked done leaves Today, and can be taken up again from the tasks already done                           | ✅     |
| APP-TEMPLATE-CRM-175 | an open deal with nothing planned is listed, one brought in from a file included, until a step is planned for it | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/see-what-is-due-today.spec.ts`
- **Config**: `src/templates/crm/config/pages/today.yaml`, `src/templates/crm/config/components/today-work.yaml`, `src/templates/crm/config/tables/tasks.yaml`

---

## US-TEMPLATE-CRM-007: Move a deal forward

**As a** person who sells,
**I want to** move a deal to its next stage in one gesture,
**so that** everyone sees where it stands.

**Status**: `[x]` Complete
**Core job 6** · **Spec**: `specs/templates/crm/move-a-deal-forward.spec.ts`

From the page of the deal with a button, or on the board by moving its card.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                            | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-176 | a deal needs only a name, and waits on the board under New                                           | ✅     |
| APP-TEMPLATE-CRM-177 | a button moves a deal to another stage, and the board shows it there after a reload                  | ✅     |
| APP-TEMPLATE-CRM-178 | a card dragged to another column of the board keeps its new stage after a reload                     | ✅     |
| APP-TEMPLATE-CRM-179 | a member changes the amount and the currency of a deal, and both show on its page and on the board   | ✅     |
| APP-TEMPLATE-CRM-180 | a deal brought in from a file is tied to its company and its contact by name, and moves the same way | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/move-a-deal-forward.spec.ts`
- **Config**: `src/templates/crm/config/pages/deals.yaml`, `src/templates/crm/config/pages/deal.yaml`

---

## US-TEMPLATE-CRM-008: Close a deal and say why

**As a** person who has just had the answer,
**I want to** close the deal, won or lost, and say why it was lost,
**so that** we learn from it.

**Status**: `[x]` Complete
**Core job 7** · **Spec**: `specs/templates/crm/close-a-deal-and-say-why.spec.ts`

From the page of the deal, or by dropping its card on Won or Lost.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                      | Status |
| -------------------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-181 | a won deal is dated today, and its contact and its company become customers                                    | ✅     |
| APP-TEMPLATE-CRM-182 | a deal marked as lost asks why, and the lost deals show the reason, what happened and the stage it had reached | ✅     |
| APP-TEMPLATE-CRM-183 | a card dropped on Lost asks why it was lost                                                                    | ✅     |
| APP-TEMPLATE-CRM-184 | a closed deal put back in play loses its closing day, its reason and the note on why it was lost               | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/close-a-deal-and-say-why.spec.ts`
- **Config**: `src/templates/crm/config/pages/_deal-lost.yaml`, `src/templates/crm/config/automations/deal-closed.yaml`, `src/templates/crm/config/automations/deal-won.yaml`, `src/templates/crm/config/automations/deal-reopened.yaml`

---

## US-TEMPLATE-CRM-009: Bring in your files

**As a** person who kept customers in another tool,
**I want to** bring in the lists I already have,
**so that** I start with my own people and not with an empty app.

**Status**: `[x]` Complete
**Area: import** · **Spec**: `specs/templates/crm/bring-in-your-files.spec.ts`

With the button of each list, and from the page that says in which order to bring the files in. The
same files given when the app is created are covered by the import stories of the command line, on
this template too (`CLI-IMPORT-INTO-TEMPLATE-015`). There, a list called Projects or Quotes is not
taken for the deals: it often holds something else than sales, so it gets a place of its own. Whoever
keeps deals under such a name adds the word to `import.yaml`.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                         | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-185 | the page that brings files in asks for the companies, the contacts, the deals and the calls, in that order                        | ✅     |
| APP-TEMPLATE-CRM-186 | a contacts file ties each person to the company it names, adds the company that is missing, and keeps where each person came from | ✅     |
| APP-TEMPLATE-CRM-187 | the same file brought in twice adds nobody and changes nothing already there                                                      | ✅     |
| APP-TEMPLATE-CRM-188 | a file brought in plans no task and points out no duplicate                                                                       | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/bring-in-your-files.spec.ts`
- **Config**: `src/templates/crm/config/pages/bring-in.yaml`, `src/templates/crm/config/tables/contacts.yaml`

---

## US-TEMPLATE-CRM-010: Look after personal details

**As a** person who keeps details about other people,
**I want to** be helped to respect what they asked and what the law asks,
**so that** I keep nobody on file against their will.

**Status**: `[x]` Complete
**Area: duties** · **Spec**: `specs/templates/crm/look-after-personal-details.spec.ts`

Three duties the app carries: people without news are pointed out, a refusal is remembered, and
where each person came from is kept. Nothing is ever deleted without someone deciding it.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                     | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-189 | people without news for three years are listed apart, and Today points to them                                                                | ✅     |
| APP-TEMPLATE-CRM-190 | a salesperson or an assistant notes that someone asked not to be contacted, and the page of that person says since when, as does a list apart | ✅     |
| APP-TEMPLATE-CRM-191 | a file brought in later with the same person does not undo what they asked                                                                    | ✅     |
| APP-TEMPLATE-CRM-192 | where a person comes from is written by hand, or kept from the public form on the contact and the deal made from their request                | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/look-after-personal-details.spec.ts`
- **Config**: `src/templates/crm/config/tables/contacts.yaml`, `src/templates/crm/config/pages/contact.yaml`

---

## US-TEMPLATE-CRM-011: Delete, bring back and erase

**As a** person who made a mistake, or was asked to forget someone,
**I want to** delete, to bring back, and to erase for good,
**so that** a mistake is repaired and a person is really forgotten.

**Status**: `[x]` Complete
**Area: delete and erase** · **Spec**: `specs/templates/crm/delete-bring-back-and-erase.spec.ts`

Deleting puts a thing in the bin, where an admin brings it back or erases it. Erasing a person is a
separate act, on their page, in two steps:

- **A member presses "Erase this person".** The name and everything that says who it was leave every
  page at once. The emptied contact, the emptied enquiries and the tasks that were only about that
  person go to the bin. The calls and the deals stay, tied to nobody.
- **An admin erases them for good from the bin.** Until then, the history of changes of each still
  holds the old words. Erasing it for good clears them, and only what was done and when is left.

Two things are kept, and the first is said by the question asked before erasing:

- A deal that stays keeps the old words in its own history until they are a year old.
- The runs of the automations that handle a person hold no value (`confidential: true`): they say
  what was done, never for whom.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                                                                                                       | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-193 | a member deletes a contact, and an admin brings them back from the bin with their company and their calls                                                                                                                                                                                                       | ✅     |
| APP-TEMPLATE-CRM-194 | a call, a task and an enquiry are deleted from their own sheet, an admin brings each of them back, and an enquiry takes its call to make along                                                                                                                                                                  | ✅     |
| APP-TEMPLATE-CRM-195 | a deleted company that a deal still names stays in the bin with the reason, and one that nothing names is erased for good                                                                                                                                                                                       | ✅     |
| APP-TEMPLATE-CRM-196 | erasing a person asks for their name, then no list and no page gives their name, their phone number or their message, what was made from their enquiry included, their calls and deals stay, and what was emptied waits in the bin, where an admin who erases it for good clears the old words from its history | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/delete-bring-back-and-erase.spec.ts`
- **Config**: `src/templates/crm/config/pages/bin.yaml`, `src/templates/crm/config/automations/erase-person.yaml`, `src/templates/crm/config/automations/enquiry-deleted.yaml`

---

## US-TEMPLATE-CRM-012: Who sees what

**As a** small business owner,
**I want to** let each person see and do only what their work needs,
**so that** I can open an account to anyone without a worry.

**Status**: `[x]` Complete
**Area: access** · **Spec**: `specs/templates/crm/who-sees-what.spec.ts`

Four roles: an admin does everything, a member sells, an assistant answers the phone, a reader only
looks.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                         | Status |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-197 | a reader opens the lists and the pages and finds nothing to add, to log or to change, and the call form and the bin are not found                 | ✅     |
| APP-TEMPLATE-CRM-198 | the sheet of a task, a call or an enquiry offers a reader no way to delete it                                                                     | ✅     |
| APP-TEMPLATE-CRM-199 | an assistant adds contacts and logs calls, sees the deals without their amounts, the page of a deal leaving out that line, and cannot change them | ✅     |
| APP-TEMPLATE-CRM-200 | only an admin is offered to delete a company or a deal, and to open the bin                                                                       | ✅     |
| APP-TEMPLATE-CRM-201 | someone who is not signed in reaches only the sign-in page and the public form, and cannot open an account                                        | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/who-sees-what.spec.ts`
- **Config**: `src/templates/crm/config/auth.yaml`, `src/templates/crm/config/tables/deals.yaml`

---

## US-TEMPLATE-CRM-013: Take in an enquiry

**As a** person whose website brings requests,
**I want to** find each request in the app with a call to make,
**so that** no request waits without an answer.

**Status**: `[x]` Complete
**Area: enquiries and the form** · **Spec**: `specs/templates/crm/take-in-an-enquiry.spec.ts`

A public form that a website can show, the list of requests waiting, and one button that turns a
request into a deal.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                       | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-202 | the public form needs only a name, thanks the visitor, and adds a waiting enquiry with a call to make today                                                     | ✅     |
| APP-TEMPLATE-CRM-203 | following up an enquiry adds the contact, their company and a new deal for whoever pressed, ties the call to make to the contact, and the enquiry stops waiting | ✅     |
| APP-TEMPLATE-CRM-204 | the form a French website shows reads in French from its title to the page that thanks the visitor                                                              | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/take-in-an-enquiry.spec.ts`
- **Config**: `src/templates/crm/config/forms/enquiry.yaml`, `src/templates/crm/config/automations/new-enquiry.yaml`, `src/templates/crm/config/automations/follow-enquiry.yaml`

---

## US-TEMPLATE-CRM-014: Start with nothing

**As a** person who starts with an empty app,
**I want to** be told on each page what to do first,
**so that** I am never in front of a blank screen.

**Status**: `[x]` Complete
**Area: no demo** · **Spec**: `specs/templates/crm/start-with-nothing.spec.ts`

The app as it is without the demo.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                       | Status |
| -------------------- | ----------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-205 | with no demo, Today says to start with the people I know, and leads to both ways of adding them | ✅     |
| APP-TEMPLATE-CRM-206 | with no demo, every list says what it is for and what to do next                                | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/start-with-nothing.spec.ts`
- **Config**: `src/templates/crm/config/pages/today.yaml`, `src/templates/crm/config/languages.yaml`

---

## US-TEMPLATE-CRM-015: Read the figures

**As a** person who runs the business,
**I want to** read what is in play, what was won and why the rest was lost,
**so that** I know where to put my time.

**Status**: `[x]` Complete
**Area: figures** · **Spec**: `specs/templates/crm/read-the-figures.spec.ts`

One page, read from the deals. An assistant is told why the page is empty for her
(`APP-TEMPLATE-CRM-199`).

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                        | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CRM-207 | the figures count the deals in play, the amount won in ninety days, the share won and the reasons for the losses | ✅     |

### Implementation References

- **E2E Spec**: `specs/templates/crm/read-the-figures.spec.ts`
- **Config**: `src/templates/crm/config/pages/figures.yaml`

---

## Ten standard requests

What a person asks the AI in the first week, in her words. A request passes when the app does
what was asked, still validates and has lost no data ([the rule](../README.md#the-ten-standard-requests)).

**Limit**: the desktop AI editor's changes do not reach an app kept in several files, which is how a
template is written.

| #   | Request                                               | Expected result                                                                                                         |
| --- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1   | Add the VAT number to companies                       | a company has a VAT number, in its sheet and on its page, and every company already there keeps its details             |
| 2   | Add a stage called Waiting for signature before Won   | the stage is on the board, in the list and in the button that moves a deal, with a chance of winning, in both languages |
| 3   | Show me the contacts I have not spoken to in a month  | a tab of the contacts lists them, the longest without news first                                                        |
| 4   | Remind me two days before a deal is due to close      | the person who follows the deal is told two days before the day it should close, once, while it is in play              |
| 5   | We say Projects, not Deals                            | every page, button and form says Projects, and no deal is lost                                                          |
| 6   | Remove the calls page, we never use it                | the page and its line in the menu are gone, and the calls already logged stay on the pages of the people                |
| 7   | Tell me why we lose deals                             | the answer comes from the reasons already on file, or points to the figures, which show them                            |
| 8   | Put each salesperson’s deals on their own page        | each salesperson has a page with the deals she follows, whoever joins later included                                    |
| 9   | Let my assistant see the contacts but not the amounts | nothing has to change: the answer says that the assistant role already works that way, and how to give it to someone    |
| 10  | Send me the week’s new deals every Monday             | an email with the deals added in the week leaves every Monday, and the answer says what sending emails still needs      |

**What counts as a pass** ([the four ways](../README.md#the-ten-standard-requests)): 7 is an answer; 9 is
"it already works so"; the eight others are changes. For 10, one email for each new deal is a pass as
long as the answer says that it is one for each.
