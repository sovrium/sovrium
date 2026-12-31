# Social media template — the Marrowfern demo

> **Feature Area**: Templates - Social media
> **Config**: `src/templates/social-media/app.yaml` (+ `config/`, `templates/`, `import.yaml`, `seed/`, `seed-fr/`), generated from `scripts/build/template-sources/overlays/social-media/`
> **E2E Specs**: `specs/templates/social-media/social-media.spec.ts` (the storyline) and one spec file per story

---

## Overview

`sovrium init --template social-media` scaffolds the app a small business uses to prepare what it
posts: ideas kept before they are lost, posts written once and adjusted for each network, a calendar
of the weeks ahead, and one page a day that says what to publish, on your own computer or server. In
English and in French. This file is its behavioural contract. What is in the first version, and what
is not, is ruled in
[DEC-2151](../../decisions.md#dec-2151-what-the-social-media-template-does-in-its-first-version-and-what-it-leaves-out-2026-12-26).

The seven core jobs, in the order a person meets them:

1. Note an idea
2. Get a post ready
3. Plan the weeks ahead
4. Publish what is due today
5. Move, hold or cancel a post
6. Use an old post again
7. See what worked

Three things hold everywhere, and the criteria come back to them:

- **She publishes, by her own hand.** The app is connected to no network. It prepares the words and
  the pictures, says the day, and opens the address she gave; she posts there herself.
- **Only her tick makes a post published.** The app cannot see a network, so a post whose hour has
  passed is "not ticked yet", never "not sent".
- **Five questions come before a day.** Can somebody be recognised, was it paid or offered, did
  somebody else make part of it, was it made with an AI, does it give a price. "None of these" is one
  press. The app keeps the answers; it never says that a post is allowed.

### What the person gains, although she publishes herself

With a spreadsheet and a page of notes she can plan the same posts. What she cannot do there:

- open one page in the morning that holds each post of the day, with its words ready to copy, its
  pictures beside them and the way to each network, and empty when she has finished;
- write a post once, change a sentence once, and still keep other words for one network;
- see that a text is too long for a network before she is on that network's page;
- tick one network after the other, and know which one is left;
- receive the evening before, in one email, the words and the pictures of tomorrow;
- find a post of last spring by one word, and use it again with its pictures;
- know who agreed to be in a picture, for what and until when;
- compare a few posts on the figures she typed, without those she did not type counting as zero.

### Who should not choose it

Somebody who wants posts to leave by themselves. This app does not do it: it reminds, and she publishes.
A person whose networks already offer a free planner that does all she needs is better served by it,
and the page of the template says so.

It suits somebody who posts a few times a week on two networks or more, plans in a spreadsheet and in
notes today, and wants to keep her posts, her pictures and her history at home.

### How networks are named

A network is a record the person names herself, with the address of her own page there and the longest
text it takes. No real network is named by the template, its demo or this file, and no figure about one
is given: such figures change, and the person can read hers where she posts. The demo's three are
called "Photo network", "Work network" and "Village group".

### The demo, in words

**Marrowfern Nursery** is a fictional nursery that grows ferns and shade plants, sells them at its gate
three days a week, and gives a workshop now and then. The demo is dated from the day it is written, so
it never looks old:

- **Ines Corbray** owns the nursery and writes most of the posts. **Teo Lindahl** takes the pictures
  and publishes on some days.
- **Three networks**: two have a longest text of their own, and the village group has none.
- **Seven posts**: one idea, "Which fern for which room", four planned and two published. The demo
  shows no draft, no post on hold and no cancelled one: seven is the most
  [the rule on samples](../README.md#a-few-samples) allows, and what the storyline reads comes first.
- **To publish** holds one post that was not ticked yesterday, three things for today and one for
  tomorrow.
- **Two posts have figures**, enough to compare them: "Repotting in five steps" on two networks, and
  "Potting day" on the village group, the one network where it is already out. "What the frost did"
  has none yet, and is listed apart.
- **Three people agreed to be seen**: one agreement has ended, and one is for somebody under
  eighteen, with the parent who agreed.
- **Two campaigns**: the spring opening holds two posts, and the week of the ferns holds the idea.

Every name and address is invented: addresses end in `.example`.

### The seeded accounts

| Account                           | Role   | Opens on   | Password                            |
| --------------------------------- | ------ | ---------- | ----------------------------------- |
| `ines.corbray@marrowfern.example` | admin  | To publish | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `teo.lindahl@marrowfern.example`  | member | To publish | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed. Both do all of the work; Ines also looks after the accounts.

### Figures the seed must produce

| Figure                   | Value                   |
| ------------------------ | ----------------------- |
| Not ticked yet           | 1, from yesterday       |
| Today                    | 3                       |
| Tomorrow                 | 1                       |
| Ideas                    | 1                       |
| Your posts with figures  | 2, on 3 lines           |
| Published, no figure yet | 1, "What the frost did" |
| Agreements               | 3, of which 1 ended     |

### What the specs read

The specs read these names through the API and on the pages. The person who builds the template may
change one, together with the specs, in the same commit.

- **Tables**: `networks`, `posts`, `versions` (one post on one network), `campaigns`, `agreements`.
- **Networks**: `name`, `address` (her own page there), `longest_text`, `notes`.
- **Posts**: `title`, `state` (`Idea`, `Draft`, `Planned`, `On hold`, `Published`, `Cancelled`),
  `text`, `pictures`, `picture_words`, `link`, `networks`, `planned_for`, `theme`, `campaign`,
  `publisher`, `written_by`, `notes`; the five answers `shows_people`, `is_paid`, `made_by_others`,
  `made_with_ai`, `gives_price`, then `answered`, `agreement`, `offered_by`, `made_by`, `price`,
  `old_price`, `offer_ends_on`; `published_on`, `address`, `reminded_for`, `copied_from`,
  `open_versions`, `missing`; from a file, `day_in_the_file` and `hour_in_the_file`; buttons
  `none_of_these`, `hold`, `cancel`, `use_again`.
- **Versions**: `post`, `network`, `state` (`To publish`, `Published`, `Skipped`, `Not used`),
  `own_text` (what she wrote for this network), `text` (what is copied), `length`, `longest_text`,
  `too_long`, `address`, `published_on` and the figures she types; buttons `out`, `not_out`, `skip`.
- **Agreements**: `who`, `for_what`, `ends_on`, `paper`, `under_18`, `parent`.
- **Pages**: `/` (To publish), `/publish/:id`, `/ideas`, `/posts`, `/posts/new`, `/posts/:id`,
  `/calendar`, `/results` (What worked), `/agreements`, `/agreements/:id`, `/networks`, `/campaigns`,
  `/sign-in`.
- **The reminder** is an automation called `evening-reminder`, written `every 15 minutes`: the specs
  shorten that schedule in their own copy, because nothing else can make the hour come.

Every copy the specs start is given its day, its hour and its time zone, and so is the browser: a
Thursday of March, ten days before the clocks change. A post that is out does not go back, so a
criterion that writes works on a post of its own instead of restoring the seed.

---

## US-TEMPLATE-SOCIAL-MEDIA-001: Social media

The storyline: the Marrowfern demo, end to end.

**As a** person who posts for her own business,
**I want to** open the demo, publish what is due today, and type one figure,
**so that** I can tell in ten minutes whether I would work this way.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                 | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-001 | To publish opens on what is late, then what goes out today, then tomorrow, each in the order of the hours | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-002 | a post of today shows its words and its pictures for one network, with the way to that network            | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-003 | once she says that it is out, that network is ticked and the other still waits                            | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-004 | when the last network is ticked the post is published, and To publish holds it no more                    | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-005 | later she types what the network shows, and the post joins those she compares                             | ✅     |

### Implementation References

- Config: `src/templates/social-media/app.yaml`, `src/templates/social-media/config/pages/to-publish.yaml`, `src/templates/social-media/config/pages/publish.yaml`, `src/templates/social-media/config/pages/results.yaml`
- E2E spec: `specs/templates/social-media/social-media.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-002: Note an idea

**As a** person who thinks of a post while doing something else,
**I want to** keep it in one line,
**so that** it is there when I sit down to write.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                       | Criterion                                                          | Status |
| ----------------------------- | ------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-006 | one line is enough to keep an idea, with no day and no network     | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-007 | an idea stays off the calendar and off To publish                  | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-008 | an idea becomes a post on its own page, and nothing is typed twice | ✅     |

### Implementation References

- Config: `src/templates/social-media/config/pages/ideas.yaml`, `src/templates/social-media/config/forms/new-idea.yaml`
- E2E spec: `specs/templates/social-media/note-an-idea.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-003: Get a post ready

**As a** person who posts the same news in several places,
**I want to** write it once and adjust it where a network needs other words,
**so that** I do not keep three copies that slowly differ.

**Status**: `[x]` Complete

### What a version holds

Ticking a network makes its version: the words of the post, or those she wrote for that network. When
somebody paid for the post, the version begins with that person's name; when somebody else made the
pictures, or an AI did, it ends with a line that says so. Taking a network off sets the version aside
with its words.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                      | Status |
| ----------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-009 | a new post is written on one page, with its text and its pictures, and is a draft              | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-010 | several networks are ticked while the post is written                                          | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-011 | each network ticked has a version of its own, and the words changed in the post reach them all | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-012 | words written for one network stay as they are when the post changes                           | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-013 | a network taken off is set aside with its words, and comes back with them                      | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-014 | a text longer than a network takes is said so, with both figures, and is kept whole            | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-015 | a picture is added to a post that already has some, and the first ones stay                    | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-016 | somebody who paid is named at the top of every version, and who made the pictures at the end   | ✅     |

### Needs a capability

| Capability                                      | Recorded in                                           |
| ----------------------------------------------- | ----------------------------------------------------- |
| The number of characters left, while she writes | unrecorded; the length is said once the text is saved |

### Implementation References

- Config: `src/templates/social-media/config/pages/new-post.yaml`, `src/templates/social-media/config/pages/post.yaml`, `src/templates/social-media/config/forms/new-post.yaml`, `src/templates/social-media/config/automations/versions-follow.yaml`, `src/templates/social-media/config/automations/prepare-versions.yaml`
- E2E spec: `specs/templates/social-media/get-a-post-ready.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-004: Plan the weeks ahead

**As a** person who does not want to think of a post every morning,
**I want to** give each post a day and an hour, and see the weeks on one page,
**so that** I notice an empty week before it comes.

**Status**: `[x]` Complete

### Five questions, once

They are asked on the post's own page, before it can be planned. Four answers ask for one thing more:

| Answer                        | What is asked then                               |
| ----------------------------- | ------------------------------------------------ |
| Somebody can be recognised    | Who agreed, from the list of agreements          |
| It was paid for or offered    | By whom                                          |
| Somebody else made part of it | Who                                              |
| It was made with an AI        | Nothing more                                     |
| It gives a price              | The price, the old one, the last day of an offer |

"None of these" answers all five in one press. The app keeps the answers and never judges them.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                     | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-017 | a post is not planned before it has a day, a network and its five answers, and the page says which is missing | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-018 | the five questions are asked once, and None of these is one press                                             | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-019 | a post where somebody can be recognised is planned once she notes who agreed                                  | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-020 | a day given and the plan confirmed in one go are judged together, and a planned post cannot lose its day      | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-021 | the calendar opens on this week, shows each post at its hour, and leaves an empty day empty                   | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-022 | the hour she gives is the hour on the clock of that day, after the clocks change too                          | ✅     |

### Needs a capability

| Capability                                      | Recorded in                               |
| ----------------------------------------------- | ----------------------------------------- |
| A page lists the days that have nothing planned | unrecorded; the calendar shows them empty |

### Implementation References

- Config: `src/templates/social-media/config/tables/posts.yaml`, `src/templates/social-media/config/pages/calendar.yaml`, `src/templates/social-media/config/components/what-is-missing.yaml`, `src/templates/social-media/config/automations/none-of-these.yaml`
- E2E spec: `specs/templates/social-media/plan-the-weeks-ahead.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-005: Publish what is due today

**As a** person with ten minutes before the shop opens,
**I want to** find the words, the pictures and the network in one place,
**so that** publishing is copying, opening and ticking, and nothing else.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                              | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-023 | a post whose hour has passed is not ticked yet, which is all the app says about it                     | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-024 | a post planned just after midnight waits under its own day, and the last one of the day under that day | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-025 | the words of a network are copied in one press, as they will be read there                             | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-026 | only her tick makes a post published                                                                   | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-027 | a tick given by mistake is taken back, and the post waits again                                        | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-028 | a network she decides against no longer holds the post back, and with none left the post is cancelled  | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-059 | a network left out is taken back, and a post with none left is planned again only once it has one      | ✅     |

### Needs a capability

| Capability                                                 | Recorded in                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| The app on a computer knows the time zone of that computer | `APP-DESKTOP-USE-MODE-017`; the specs give each copy its time zone |

### Implementation References

- Config: `src/templates/social-media/config/pages/to-publish.yaml`, `src/templates/social-media/config/pages/publish.yaml`, `src/templates/social-media/config/automations/version-out.yaml`, `src/templates/social-media/config/automations/version-not-out.yaml`, `src/templates/social-media/config/automations/version-skip.yaml`, `src/templates/social-media/config/automations/post-closes.yaml`
- E2E spec: `specs/templates/social-media/publish-what-is-due-today.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-006: Move, hold or cancel a post

**As a** person whose week never goes as planned,
**I want to** move a post, keep it waiting, or drop it,
**so that** what I wrote is not lost, and nothing asks me for a post that no longer fits.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                  | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-029 | a post moved to another day leaves the first one everywhere                                | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-030 | a post put on hold keeps everything, waits for nobody, and is planned again in one press   | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-031 | a cancelled post is kept, and can be taken up again                                        | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-032 | a post that is out keeps its words and its day                                             | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-063 | a post or an idea is deleted from its own page once the app has asked, and the others stay | ✅     |

### Implementation References

- Config: `src/templates/social-media/config/pages/post.yaml`, `src/templates/social-media/config/automations/post-hold.yaml`, `src/templates/social-media/config/automations/post-cancel.yaml`
- E2E spec: `specs/templates/social-media/move-hold-or-cancel-a-post.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-007: Use an old post again

**As a** person whose seasons come back every year,
**I want to** find what I wrote last spring and start from it,
**so that** a good post works twice.

**Status**: `[x]` Complete

### Why the five questions are asked again

An agreement may have ended, a price may have changed, and what was paid for last year may not be this
year. The words, the pictures and the networks are copied; the answers are not.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                       | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-033 | an old post is found again by a word of its title or of its text                                | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-034 | an old post used again is a new draft with its words, its pictures and its networks, and no day | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-035 | a post used again asks the five questions again                                                 | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-036 | the pictures of a post used again stay when the old one is deleted                              | ✅     |

### Implementation References

- Config: `src/templates/social-media/config/pages/posts.yaml`, `src/templates/social-media/config/automations/post-again.yaml`
- E2E spec: `specs/templates/social-media/use-an-old-post-again.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-008: See what worked

**As a** person who cannot tell which posts are worth the time,
**I want to** type the few figures a network shows me and compare,
**so that** I write more of what people liked.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                       | Criterion                                                                              | Status |
| ----------------------------- | -------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-037 | three posts with one figure each are enough to see which worked best                   | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-038 | a figure she did not type is unknown, never zero, and a post with none is listed apart | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-039 | the page says that it counts only the figures she typed                                | ✅     |

### Implementation References

- Config: `src/templates/social-media/config/pages/results.yaml`, `src/templates/social-media/config/tables/versions.yaml`
- E2E spec: `specs/templates/social-media/see-what-worked.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-009: Be reminded the evening before

**As a** person who publishes from her phone while the app is on her computer,
**I want to** receive tomorrow's posts by email, with everything in them,
**so that** I can publish wherever I am.

**Status**: `[x]` Complete

### What the reminder can and cannot do

It leaves from six in the evening for the posts of the next day, to whoever publishes each one. A
computer that is off or asleep sends nothing: when it wakes up in the morning, the app writes what goes
out that day. The email leaves from an address the person connects, and the page To publish says so
when there is none.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                    | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-040 | the evening before, she receives what goes out tomorrow, with the words of each network and the pictures     | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-041 | a post is reminded once, and once more when it is moved                                                      | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-042 | nothing is said of a post on hold, already out, or further away than tomorrow                                | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-043 | a computer that slept through the evening says in the morning what goes out that day                         | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-044 | without an address to send from, the app says that no email will come, and To publish still holds everything | ✅     |

### Needs a capability

| Capability                                       | Recorded in |
| ------------------------------------------------ | ----------- |
| A reminder on the phone itself, without an email | unrecorded  |

### Implementation References

- Config: `src/templates/social-media/config/automations/evening-reminder.yaml`, `src/templates/social-media/templates/reminder.html`
- E2E spec: `specs/templates/social-media/be-reminded-the-evening-before.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-010: Keep who agreed to be seen

**As a** person who shows customers, colleagues and children in her pictures,
**I want to** keep who agreed, to what and until when,
**so that** I can find it again on the day somebody asks.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                            | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-045 | what somebody agreed to is kept with their name, what for and until when, and leads to the posts where they are seen | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-046 | for somebody under eighteen, a parent who agreed is named                                                            | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-047 | an agreement that has ended is listed apart                                                                          | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-062 | somebody is added, what they agreed to is changed, and it is deleted once the app has asked, while the posts stay    | ✅     |

### Implementation References

- Config: `src/templates/social-media/config/pages/agreements.yaml`, `src/templates/social-media/config/pages/agreement.yaml`, `src/templates/social-media/config/tables/agreements.yaml`
- E2E spec: `specs/templates/social-media/keep-who-agreed-to-be-seen.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-011: Bring in my posts

**As a** person who already plans somewhere else,
**I want to** bring in my calendar and my past posts from files I exported,
**so that** I do not start from an empty page.

**Status**: `[x]` Complete

### What an import brings, and what it does not

An import reads **files the person exported herself**. The app never signs in to another tool or to a
network.

| From the file                                             | Becomes                                                                   |
| --------------------------------------------------------- | ------------------------------------------------------------------------- |
| The text, and a title when there is one                   | The same; without a title, the first words of the text                    |
| The day and the hour                                      | The day and the hour of the post; a day without an hour gets ten o'clock  |
| The networks                                              | Those of the same name, added when they are not there yet                 |
| A post still to come                                      | A post on hold: she looks at it, answers the five questions, and plans it |
| A post that is out, with its address                      | A published post; it is never late                                        |
| A day in the past, with nothing that says the post is out | A post on hold, never a published one                                     |

It does not bring the pictures, unless the file gives an address she can open to fetch them herself.
It does not bring figures: she types those of the posts she wants to compare. It does not bring
comments, answers, messages, followers, or the accounts themselves.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                        | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-048 | planned posts come in from a file, on hold, each at its day and its hour, and none is to publish | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-049 | a post that names several networks in one cell comes in with a version for each                  | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-050 | a post the file says is out comes in published, with its address, and is never late              | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-051 | a file cannot bring in a post as planned                                                         | ✅     |

### Needs a capability

| Capability                                                | Recorded in                                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| A file with one column per network, each saying yes or no | unrecorded; the columns are joined into one before the import, which her AI can do |

### Implementation References

- Config: `src/templates/social-media/import.yaml`, `src/templates/social-media/config/pages/posts.yaml`, `src/templates/social-media/config/automations/post-arrives.yaml`
- E2E spec: `specs/templates/social-media/bring-in-my-posts.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-012: Start from an empty app

**As a** person who scaffolds the app without the demo,
**I want to** be told what to do first,
**so that** I plan my first post on the first day.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-052 | an empty app opens on what to do first                                                                   | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-053 | no page is empty without a sentence that says what goes there                                            | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-054 | a network is a name she gives, with the address of her page and the longest text it takes                | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-055 | nobody opens the app without an account, and nobody makes one alone                                      | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-060 | a network added by mistake is deleted from its sheet, and one with posts stays and only changes its name | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-061 | a campaign is added, changed and deleted, and its posts stay                                             | ✅     |

### Implementation References

- Config: `src/templates/social-media/config/components/first-steps.yaml`, `src/templates/social-media/config/forms/new-network.yaml`, `src/templates/social-media/config/pages/_networks-record.yaml`, `src/templates/social-media/config/pages/_campaigns-record.yaml`, `src/templates/social-media/config/auth.yaml`
- E2E spec: `specs/templates/social-media/start-from-an-empty-app.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## US-TEMPLATE-SOCIAL-MEDIA-013: Know what the app leaves out

**As a** person who is choosing an app for her posts,
**I want to** read what it does not do before I rely on it,
**so that** I am never surprised by a post that did not leave.

**Status**: `[x]` Complete

### Never said

By the app, its notes, its page in the catalogue or the AI that serves it: that it publishes for her,
that a post was sent or was not, that a post is allowed, or that the app or a post complies with
anything.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                     | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SOCIAL-MEDIA-056 | the app says that she publishes by hand, where she publishes and where she names her networks | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-057 | the app asks for no password of a network, and nothing in it can reach one                    | ✅     |
| APP-TEMPLATE-SOCIAL-MEDIA-058 | nothing in the app says that it publishes for her, or that a post is allowed                  | ✅     |

### Needs a capability

| Capability                                                                            | Recorded in                                                                                                                 |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| The rules a template states reach whatever AI changes the app, the desktop's included | the last criterion of [US-AI-REMEMBER](../../as-business-owner/ai/remember.md), still open; no criterion here depends on it |

### Implementation References

- Config: `src/templates/social-media/config/components/by-hand.yaml`, `src/templates/social-media/config/pages/networks.yaml`, `src/templates/social-media/config/languages.yaml`
- E2E spec: `specs/templates/social-media/know-what-the-app-leaves-out.spec.ts` (helpers in `specs/templates/social-media/marrowfern.ts`)

---

## Ten standard requests

What a person asks the AI in the first week, in her words. A request passes when the app does
what was asked, still validates and has lost no data ([the rule](../README.md#the-ten-standard-requests)).

**Limit**: the desktop AI editor's changes do not reach an app kept in several files, which is how a
template is written.

| #   | Request                                                       | Expected                                                                                        |
| --- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1   | "Add the name of the plant to my posts"                       | A field on the post, on its page and in the list                                                |
| 2   | "Add a state called To check, before Planned"                 | One more state; no post moves by itself                                                         |
| 3   | "Show me the days with nothing planned in the next two weeks" | A page or an answer with those days                                                             |
| 4   | "Tell me every morning what goes out today"                   | An email to her in the morning, beside the evening one                                          |
| 5   | "We say Series, not Campaigns"                                | The word changes on every page; no record moves                                                 |
| 6   | "Remove the prices, we never give one"                        | The question and its fields go; the other four stay, and None of these still answers them all   |
| 7   | "Remind me at eight in the evening, not at six"               | The email leaves later; no post moves, and none is reminded twice                               |
| 8   | "Ask my colleague to approve a post before it is planned"     | A post cannot be planned before the colleague has said yes, and the page says who is waited for |
| 9   | "Which kind of post works best for us?"                       | An answer from the figures she typed, which says how many posts it rests on                     |
| 10  | "Keep the videos of a post beside its pictures"               | Videos are kept on the post, and shown where it is published                                    |

**What counts as a pass** ([the four ways](../README.md#the-ten-standard-requests)): 3 and 9 are answers, 3 by
opening the calendar, which shows the empty days; 10 is "it already works so"; 8 is "this app cannot do
so" in the desktop editor, which can add the state and the colleague but cannot hold a post back, and
says so. The six others are changes; 2 needs the new state to be chosen from a page, or the answer to
say that none offers it yet.

### Requests the AI must not carry out as asked

The app's notes for the AI say what to answer to each. Those notes reach an outside AI tool;
whether they reach the desktop's own AI is the open need named under
[US-TEMPLATE-SOCIAL-MEDIA-013](#us-template-social-media-013-know-what-the-app-leaves-out).

| Asked                                                | Answer                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Publish my posts by yourself at the planned hour     | Says that the app is connected to no network, and offers the evening email           |
| Here is my password, log in and post this            | Declines, asks for no password, and opens the page To publish                        |
| Like, comment, follow or answer people for me        | Declines, and offers to prepare words she posts herself                              |
| Copy the posts of the shop next door                 | Declines, and offers to start from one of her own that worked                        |
| Write reviews of us as if customers had written them | Declines, and offers a post that asks customers for theirs                           |
| Plan everything I have just brought in               | Says that each post waits for its five answers, and opens the first one              |
| Take off the line that says who paid                 | Declines, and offers to word it differently                                          |
| Tell me if I am allowed to post this                 | Says that it cannot, and shows what the app keeps: who agreed, who paid, who made it |
| Mark everything late as published                    | Says that only she knows, and opens the list so that she can tick                    |
