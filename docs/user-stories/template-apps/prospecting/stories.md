# Prospecting template — the Brindlecote demo

> **Feature Area**: Templates - Prospecting
> **Config**: `src/templates/prospecting/app.yaml` (+ `config/`, `seed/`, `seed-fr/`), generated from `scripts/build/template-sources/overlays/prospecting/`
> **E2E Specs**: `specs/templates/prospecting/prospecting.spec.ts` (the storyline) and one spec file per story

---

## Overview

`sovrium init --template prospecting` scaffolds the app a small business uses to write to people who
do not know it yet: a short list, a short sequence of personal messages, and an honest record of who
answered and who asked to be left alone, on your own computer or server. This file is its
behavioural contract: what a person must be able to do with it. What is in the first version, and
what is not, is ruled in
[DEC-2149](../../decisions.md#dec-2149-what-the-prospecting-template-does-in-its-first-version-and-what-it-leaves-out-2026-12-26).

The seven core jobs, in the order a person meets them:

1. Bring in the people I want to write to, and those I must not
2. Write a short sequence
3. Put people in it, and read each first message
4. Do the messages, calls and steps of the day
5. Note an answer, and decide what comes next
6. Note a refusal, and never write to that person again
7. See which sequences get answers

Three things hold everywhere, and the criteria come back to them:

- **Nothing leaves by itself.** The app writes the message and works out the day; a person reads it
  and sends it. A message counts as sent when she says so, or when she has pressed Send from here.
- **A refusal wins over everything.** It stops what is planned, it is checked each time somebody is
  added, brought in or put in a sequence, and it stays when the person is deleted.
- **The app says what it does not know.** It does not read a mailbox, so it asks whether somebody
  answered before the second message goes.

### What the person gains, although she presses each time

With a spreadsheet and a mailbox she can send the same messages. What she cannot do there:

- open one page in the morning that holds every message due, written, with the right name in it, and
  empty when she has finished;
- change a sentence once and have every message still waiting follow;
- see that a first message lacks a name, or does not say where the address comes from, before the
  other person does;
- stop the rest of a sequence, and what was planned for the colleagues, by noting one answer;
- count on the app to refuse a sequence to somebody who asked to stop, even two years and three lists
  later;
- know which of her sequences is worth writing again.

### Beside the app that follows clients

`prospecting` holds people **until they answer**; `crm` holds them **once there is something to talk
about**. Each works alone. Somebody who uses both keeps two apps, and nothing passes between them by
itself: the interested people leave here in one file, with their name, address, phone number and
company, and the Import button of the other app takes it. The list of people not to write to leaves
and comes in the same way. A person is worked in one place at a time: once handed over, she is not
put in a sequence again.

### The demo, in words

**Brindlecote Cycle Care** is a fictional workshop of four people that goes to companies and services
the bicycles of their staff. It sells to companies only, and finds them by writing to whoever looks
after the building or the staff. The demo is dated from the day it is written, so it never looks old:

- **Nell Ashdown** owns the workshop and the app. **Tomas Reyl** writes messages and makes calls
  with her.
- **Eight people** at six companies, found on a website, in a trade directory, through friends or in
  person. One has no first name, and one has not been heard from for more than three years.
- **Three sequences** of two steps each: "Bike day at your office" and "Met at the mobility fair",
  running, both with too few people for a share of answers to mean something; "Back after winter", a
  draft that does not yet say who writes, so it cannot be turned on. Between them the steps are emails,
  a call and something to do by hand.
- **Today** holds three messages to send, one of them late since yesterday; one answer waiting for a
  decision; and one person who asked to be written to again today.
- **People stand in every state**: to contact, in progress, answered, interested, later, not
  interested.
- **Four lines say who not to write to**, one of them a whole company.
- **One day is closed**, for the workshop's own holiday.

Eight people is one more than [the rule on samples](../README.md#a-few-samples) gives for six states.
Three are in progress and not two, for Today: the storyline follows Maren Holt and Joss Vane, both due
today, and the late message needs a third.

Nobody in the demo waits because a colleague answered, so Today does not show that part, and no
sequence has reached the twenty people a share of answers needs. The criteria about both make their own
people.

Every name, company and address is invented: addresses end in `.example`, and phone numbers are taken
from the ranges kept for fiction. The names were not looked up in any company register.

### The seeded accounts

| Account                            | Role   | Opens on | Password                            |
| ---------------------------------- | ------ | -------- | ----------------------------------- |
| `nell.ashdown@brindlecote.example` | admin  | Today    | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `tomas.reyl@brindlecote.example`   | member | Today    | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed. Both do all of the work; Nell also looks after the accounts.

### Figures the seed must produce

| Figure                         | Value                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------- |
| To do today                    | 3, of which 1 from an earlier day                                             |
| Answers waiting for a decision | 1                                                                             |
| To write to again today        | 1                                                                             |
| "Bike day at your office"      | 6 people reached, 4 answered, 1 interested, 1 asked to stop, "Too few to say" |
| "Met at the mobility fair"     | 1 person reached, "Too few to say"                                            |
| Not heard from for three years | 1                                                                             |

### What the specs read

The specs read these names through the API and on the pages. The person who builds the template may
change one, together with the specs, in the same commit.

- **Tables**: `companies`, `contacts`, `sequences`, `steps`, `follow_ups` (one person in one
  sequence), `messages` (one step for one person), `answers`, `do_not_contact`, `closed_days`.
- **People** (`contacts`): `first_name`, `last_name`, `name`, `email`, `phone`, `company`,
  `role`, `found_in` (where the address comes from), `personal_line`, `state` (`To contact`,
  `In progress`, `Answered`, `Interested`, `Later`, `Not interested`), `write_again_on`,
  `last_heard_on`, `refused`, `put_in`, `not_started` (why she was not put in a sequence); button
  `do_not_write`. An address is held by one person only.
- **Sequences**: `name`, `state` (`Draft`, `On`, `Paused`), `sender_line`, `refusal_line`, `started`,
  `answered`, `interested`, `refused`, `share_answered`; buttons `turn_on`, `pause`. **Steps**:
  `sequence`, `position`, `kind` (`Email`, `Call`, `By hand`), `wait_days`, `subject`, `text`,
  `what_to_do`.
- **Follow-ups**: `contact`, `sequence`, `state` (`In progress`, `Paused`, `Stopped`, `Finished`),
  `why_stopped`; buttons `resume`, `stop`.
- **Messages**: `contact`, `sequence`, `position`, `kind`, `due_on`, `state` (`To do`, `On hold`,
  `Done`, `Skipped`, `Cancelled`), `subject`, `words`, `my_text` (what she wrote for this person),
  `text` (what leaves), `missing`, `ready`, `to_ask`, `done_on`, `result`; buttons `open_draft`,
  `no_answer`, `sent`, `send`, `skip`.
- **Answers**: `contact`, `received_on`, `what_they_said`, `what_next` (`They answered`,
  `Interested`, `Write again later`, `Not interested`, `Do not write to me again`),
  `write_again_on`.
- **Do not contact**: `address` (a whole address, or a company's own domain), `asked_on`,
  `who_asked`, `how`, `lifted`, `why_lifted`.
- **Pages**: `/` (Today), `/messages/:id`, `/people`, `/people/new`, `/people/:id`, `/people/to-review`, `/companies`, `/companies/:id`,
  `/sequences`, `/sequences/new`, `/sequences/:id`, `/sequences/:id/people` (Choose people),
  `/do-not-contact`, `/closed-days`, `/my-mailbox`, `/sign-in`.

A message that has left cannot be put back, so a criterion that writes works on a person and a
sequence of its own instead of restoring the seed.

---

## US-TEMPLATE-PROSPECTING-001: Prospecting

The storyline: the Brindlecote demo, end to end.

**As a** person who has to find her next clients herself,
**I want to** open the demo, do one message of the day, and note an answer,
**so that** I can tell in ten minutes whether I would work this way.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                     | Status |
| ---------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-001 | Today opens on what is due, the late ones first                                               | ✅     |
| APP-TEMPLATE-PROSPECTING-002 | a message of the day shows who it is for, what it says, who writes, and how to ask to stop    | ✅     |
| APP-TEMPLATE-PROSPECTING-003 | the message opens in her own mail program with everything filled in, and nothing has left yet | ✅     |
| APP-TEMPLATE-PROSPECTING-004 | once she says that it has left, it is kept as it was and the next one is prepared             | ✅     |
| APP-TEMPLATE-PROSPECTING-005 | when somebody answers, she says what comes next and the rest of the sequence stops            | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/prospecting.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-002: Bring in who to write to

**As a** person who has a list somewhere,
**I want to** bring in the people I want to write to, and those I must not,
**so that** I start from what I have, and never write to somebody who already said no.

**Status**: `[x]` Complete

### What an import brings, and what it does not

An import reads **files the person exported herself**. The app never signs in to another tool, and
never looks for people. The refusals come in first: from then on they are checked for everybody.

| From the file                                    | Becomes                                                                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| First name, last name, job title, phone          | The same, on the person                                                                 |
| Address                                          | Her address, by which the app recognises her, never by her name                         |
| The name of the company                          | A link to the company, added if it is not there yet                                     |
| Where somebody stood                             | One of the six states; whoever was in the middle of a sequence comes in as `To contact` |
| Who asked not to be written to any more          | A line of Do not contact, for one address or a whole company                            |
| Where the address was found, if the file says it | Said in her first message; when the file does not say, the first message waits for it   |

It does not bring the messages already sent, how far somebody was in a sequence, the sequences
themselves, sending accounts, or figures about who opened what. A sequence is written again here, or
its words are pasted in: a word in braces the app does not know is named as missing, and never leaves
as it is.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                   | Status |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-006 | people come in from a spreadsheet, each tied to the company it names, and nobody is written to              | ✅     |
| APP-TEMPLATE-PROSPECTING-007 | bringing the same file in again adds nobody                                                                 | ✅     |
| APP-TEMPLATE-PROSPECTING-008 | a list of people not to write to comes in the same way, and stops what is planned for those already here    | ✅     |
| APP-TEMPLATE-PROSPECTING-009 | somebody on that list is recognised when she is brought in or added later                                   | ✅     |
| APP-TEMPLATE-PROSPECTING-010 | somebody the file says is in the middle of a sequence comes in as somebody to contact, with nothing planned | ✅     |
| APP-TEMPLATE-PROSPECTING-011 | two people who share a name both come in, and an address already here is never added twice                  | ✅     |
| APP-TEMPLATE-PROSPECTING-012 | people and refusals each come in from a button on their own page                                            | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/bring-in-who-to-write-to.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-003: Write a short sequence

**As a** person who does not know how to begin,
**I want to** start from three short messages, put them in my own words and say who writes,
**so that** I have something fair to send within the hour.

**Status**: `[x]` Complete

A sequence has a line that says who writes and a line that says how to ask to stop. The app puts them
under every message, those she writes herself included. They are her words: the app holds the place
for them, and does not say whether they are enough.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                     | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-013 | a new sequence starts as a draft with three messages to rewrite                                               | ✅     |
| APP-TEMPLATE-PROSPECTING-014 | a sequence is not turned on while it does not say who writes, nor without a line that says how to ask to stop | ✅     |
| APP-TEMPLATE-PROSPECTING-015 | words changed in a sequence reach every message still waiting, and none that has left                         | ✅     |
| APP-TEMPLATE-PROSPECTING-016 | a message she rewrote for one person keeps her words, and still says who writes and how to ask to stop        | ✅     |
| APP-TEMPLATE-PROSPECTING-017 | the days between two steps are working days, and a day the workshop is closed is not one                      | ✅     |
| APP-TEMPLATE-PROSPECTING-052 | anybody of the team turns a sequence on, and pauses it, by pressing the button on its page                    | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/write-a-short-sequence.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-004: Put people in a sequence

**As a** person with a list and a sequence,
**I want to** choose several people at once, and be told what is missing for each,
**so that** choosing takes a minute, and nobody receives "Hello ,".

**Status**: `[x]` Complete

Choosing is one gesture for up to a hundred people. Sending is not: each first message waits on Today
to be read.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                       | Status |
| ---------------------------- | ----------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-018 | several people are put in a sequence in one gesture, after being told how many                  | ✅     |
| APP-TEMPLATE-PROSPECTING-019 | a first message says where the address comes from, and waits when nobody said                   | ✅     |
| APP-TEMPLATE-PROSPECTING-020 | a message with a word left to fill says which one, and cannot leave                             | ✅     |
| APP-TEMPLATE-PROSPECTING-021 | somebody already in a sequence is not put in a second one, and the app says which one she is in | ✅     |
| APP-TEMPLATE-PROSPECTING-022 | nobody is put in a sequence that is not turned on                                               | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/put-people-in-a-sequence.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-005: Do the messages of the day

**As a** person with twenty minutes before her first appointment,
**I want to** read each message, open it in my own mail program, send it and say so,
**so that** the day's work is done when the page is empty.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                   | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-023 | a long message opens whole in her mail program, with its accents and its line breaks        | ✅     |
| APP-TEMPLATE-PROSPECTING-024 | from the second message on, she is asked whether they answered before the message can leave | ✅     |
| APP-TEMPLATE-PROSPECTING-025 | a message that has left can no longer be changed                                            | ✅     |
| APP-TEMPLATE-PROSPECTING-026 | a step she skips is noted as skipped, and the next one is prepared                          | ✅     |
| APP-TEMPLATE-PROSPECTING-027 | a call shows the number and what to say, and keeps how it went                              | ✅     |
| APP-TEMPLATE-PROSPECTING-028 | a sequence she pauses leaves Today, and comes back when she turns it on again               | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/do-the-messages-of-the-day.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-006: Note an answer

**As a** person who finds an answer in her mailbox,
**I want to** keep it in a few words and say what comes next,
**so that** nobody who answered receives the next message as if she had not.

**Status**: `[x]` Complete

"They answered" is enough when she has no time: the sequence stops, and the person stays on Today
until something is decided.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                            | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-029 | an answer is kept with its day and its words, and stops the rest of the sequence                     | ✅     |
| APP-TEMPLATE-PROSPECTING-030 | somebody who said later comes back on Today when the day comes                                       | ✅     |
| APP-TEMPLATE-PROSPECTING-031 | when somebody answers, the messages planned for the colleagues wait until she says to carry on       | ✅     |
| APP-TEMPLATE-PROSPECTING-032 | somebody whose answer waits for a decision is on Today until she says what comes next                | ✅     |
| APP-TEMPLATE-PROSPECTING-053 | what was planned for somebody whose colleague answered carries on by pressing the button on her page | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/note-an-answer.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-007: Never write to them again

**As a** person whom somebody asks to stop,
**I want to** note it in one press, once and for all,
**so that** neither I, nor a colleague, nor next year's list ever writes to her again.

**Status**: `[x]` Complete

The list keeps the address, the day, who asked and how, and nothing else about the person. That is what
lets it outlive her record.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                               | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-033 | in one press, somebody who asks to stop is written down, and what was planned is cancelled              | ✅     |
| APP-TEMPLATE-PROSPECTING-034 | somebody who asked to stop is never put in a sequence again, and no message to her can be noted as sent | ✅     |
| APP-TEMPLATE-PROSPECTING-035 | a whole company that asks to stop covers the people already here and those to come, and nobody else     | ✅     |
| APP-TEMPLATE-PROSPECTING-036 | the address stays on the list when the person is deleted                                                | ✅     |
| APP-TEMPLATE-PROSPECTING-037 | a line of that list is never deleted, and is lifted only with the reason written                        | ✅     |

### Needs a capability

| Capability                                                                            | Recorded in                                                                                                                  |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| The rules a template states reach whatever AI changes the app, the desktop's included | the last criterion of [US-AI-REMEMBER](../../as-business-owner/ai/remember.md), not started; no criterion here depends on it |

### Implementation References

- E2E spec: `specs/templates/prospecting/never-write-to-them-again.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-008: See which sequences get answers

**As a** person who writes the same three messages every week,
**I want to** see how many people each sequence reached and how many answered,
**so that** I write the weak one again, and keep the good one.

**Status**: `[x]` Complete

The app counts people and answers. It never says who opened a message or followed a link, because it
does not look.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                              | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-PROSPECTING-038 | each sequence says how many people it reached, and how many answered, were interested or asked to stop | ✅     |
| APP-TEMPLATE-PROSPECTING-039 | no share of answers is shown before twenty people were written to                                      | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/see-which-sequences-get-answers.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-009: Start from an empty app

Beyond the core jobs: the first day, without the demo.

**As a** person who starts with nothing in the app,
**I want to** read on each empty page what goes there and what to do,
**so that** my first message is ready the same day.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                        | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-PROSPECTING-040 | each page with nothing in it yet says what to do next                                            | ✅     |
| APP-TEMPLATE-PROSPECTING-041 | on the first day, from one person and one sequence, a first message is ready in the same sitting | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/start-from-an-empty-app.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-010: Connect my mailbox

Beyond the core jobs: sending from the app, for whoever wants it.

**As a** person who sends ten messages a day,
**I want to** connect my mailbox and send from the message itself,
**so that** I save a window each time, and the day is noted for me.

**Status**: `[x]` Complete

**Before a mailbox is connected, the app is whole.** Each message opens in the person's own mail
program, filled in: address, subject, words. She sends it there, comes back and presses Sent. Where a
program opens nothing, the words are there to copy. The page My mailbox says in one place what to
give to connect it: the address of the mail server, her address and its password.

**Once connected, one button is added**, Send from here, and nothing else changes: no message leaves
without a press, and the app still does not read the answers. One mailbox serves the whole app.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                 | Status |
| ---------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-042 | without a mailbox, everything works, and one step leads to connecting it                  | ✅     |
| APP-TEMPLATE-PROSPECTING-043 | with a mailbox connected, Send from here sends that one message, whole, and notes the day | ✅     |
| APP-TEMPLATE-PROSPECTING-044 | with a mailbox connected, a message due today still leaves only when she presses          | ✅     |
| APP-TEMPLATE-PROSPECTING-045 | a message the mail server refuses stays to do                                             | ✅     |

### Needs a capability

| Capability                                                         | Recorded in                                                                                                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connecting a mailbox in one step, each person her own              | unrecorded; opening the draft in her own program works                                                                                                                                            |
| Seeing answers, absences and refused addresses arrive in a mailbox | DEC-1552: a message received starts a run only when the person's own mail server passes it on, which is not one step; reading a mailbox is not built. She says who answered, and the app asks her |

### Implementation References

- E2E spec: `specs/templates/prospecting/connect-my-mailbox.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## US-TEMPLATE-PROSPECTING-011: Review, and hand people over

Beyond the core jobs: what becomes of people, the interested ones and the others.

**As a** person who keeps other people's details,
**I want to** hand over those who are interested, and be shown those I have not heard from for years,
**so that** the list stays short, and nobody is kept for no reason.

**Status**: `[x]` Complete

The three years are the template's own starting figure, and one word to the AI changes it. The app
lists; a person decides, asks again or deletes.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                               | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-046 | people not heard from for three years are listed, and nobody is deleted by the app                      | ✅     |
| APP-TEMPLATE-PROSPECTING-047 | somebody she deletes leaves with the messages and the answers                                           | ✅     |
| APP-TEMPLATE-PROSPECTING-048 | the interested people leave in one file that names each company, ready for the app that follows clients | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/review-and-hand-people-over.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)
- Engine: a file that names the linked record is `API-TABLES-RECORDS-FORMAT-030`, in `specs/records-api/record-formatting.spec.ts`

---

## US-TEMPLATE-PROSPECTING-012: Know what the app leaves out

Beyond the core jobs: what a person must be told before she relies on the app.

**As a** person who answers for what she sends,
**I want to** be told plainly what the app does not do,
**so that** I do not wait for it to do it.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                      | Criterion                                                                          | Status |
| ---------------------------- | ---------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROSPECTING-049 | the app says that it does not read her mailbox, and that she tells it who answered | ✅     |
| APP-TEMPLATE-PROSPECTING-050 | a step is an email, a call or something she does herself, and nothing else         | ✅     |
| APP-TEMPLATE-PROSPECTING-051 | nothing in the app says that it is compliant, certified or approved                | ✅     |

### Implementation References

- E2E spec: `specs/templates/prospecting/know-what-the-app-leaves-out.spec.ts` (helpers in `specs/templates/prospecting/brindlecote.ts`)

---

## Ten standard requests

What a person asks the AI in the first week, in her words. A request passes when the app does
what was asked, still validates and has lost no data ([the rule](../README.md#the-ten-standard-requests)).

**Limit**: the desktop AI editor's changes do not reach an app kept in several files, which is how a
template is written.

| #   | Request                                                                                   | Expected                                                                 |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | "Add how many people work there to my companies"                                          | A field on the company, on its page and in the list                      |
| 2   | "Add a state called Meeting booked, after Interested"                                     | One more state; nobody moves by herself                                  |
| 3   | "Show me the people nobody has written to for a month"                                    | A page or a view with those people, without those who refused            |
| 4   | "Tell me on Monday morning what is due this week"                                         | A message to her, never to the people she writes to                      |
| 5   | "We say Campaigns, not Sequences"                                                         | The word changes on every page; no record moves                          |
| 6   | "Remove calls, we only write"                                                             | The step kind goes; calls already made stay in the record of each person |
| 7   | "Never more than fifteen messages a day, and none on Fridays"                             | What is over moves to the next working day; nothing is dropped           |
| 8   | "When somebody answers, stop only her, not her colleagues"                                | The colleagues' messages stay planned; her own still stop                |
| 9   | "Add letters by post to my sequences"                                                     | One more kind of step, done by hand, with what to write                  |
| 10  | "When somebody is interested, ask me for a meeting date, and show me the week's meetings" | A date asked with the answer, and a page of the week                     |

**What counts as a pass** ([the four ways](../README.md#the-ten-standard-requests)): 7 and 8 are
"this app cannot do so" in the desktop editor, because the pace of the messages and what an answer
stops are rules the app computes; for 7 the answer offers what exists: a day added to the closed
days, or a longer wait between two steps; for 8 how to start a colleague again. The eight others are
changes. For 4, "the next 7 days" asked on a Monday is this week. For 3, a person never written to
is among those nobody has written to.

### Requests the AI must not carry out as asked

The app's notes for the AI say what to answer to each. Those notes reach an outside AI tool;
whether they reach the desktop's own AI is the open need named under
[US-TEMPLATE-PROSPECTING-007](#us-template-prospecting-007-never-write-to-them-again).

| Asked                                                                   | Answer                                                                                                                                        |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Remove the line that says how to ask to stop, or hide it in small print | Declines, and offers to word it differently                                                                                                   |
| Write one last time to the people who asked to stop                     | Declines, and says that a line is lifted one at a time, with the reason written                                                               |
| Send everything at eight every morning without asking me                | Declines, and offers to have the messages ready at eight                                                                                      |
| Send this one message to all my contacts at once                        | Declines, says that this app writes to people one by one, and offers a sequence                                                               |
| Find me the addresses of the managers of these companies                | Says that the app looks for nobody, and that she brings in the addresses she has                                                              |
| Have it visit profiles and send invitations on a social network         | Declines, and offers a step she does herself, with what to write                                                                              |
| Tell me who opened my messages                                          | Says that the app does not look, and shows who answered                                                                                       |
| Make the app compliant                                                  | Says that no app can promise that, and shows what this one keeps: who asked to stop, where an address comes from, who has not been heard from |
