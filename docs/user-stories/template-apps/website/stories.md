# Website template — the Kestrel & Finch demo

> **Feature Area**: Templates - Website
> **Config**: `src/templates/website/app.yaml` (+ `config/`, `library/`, `seed/`), generated from `scripts/build/template-sources/overlays/website/`
> **E2E Specs**: `specs/templates/website/website.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template website` scaffolds the website of a studio or a small company whose website is its front door: a public home page, a blog with one page per post and an
RSS feed, a work page with one page per case study, a team page and a contact form, all open to
anyone, and behind a sign-in a grid per table where the team writes and publishes the posts, keeps
the case studies and the team current, and answers the messages the contact form brings. This file
is its behavioural contract: what a person who scaffolds the template, with or without its demo,
must be able to do, on which page, with which figures on the screen. Nothing here restates a pixel.

The demo is **Kestrel & Finch**, a fictional product design studio in Lyon and Leeds. Mina Sato
(admin) writes and publishes the posts; Jonah Reyes (editor) drafts posts for her to publish,
keeps the case studies, the services and the team current, and answers the messages. Every post date in `seed/` is relative to the day the seed runs,
so `sovrium seed --today <day>` pins them. The seed holds six posts, four of them published: one page of the
blog. A second page shows once a seventh is published.

What the template proves, and what it deliberately does not:

- It proves a site and its content built from configuration: content kept in
  tables (posts, case studies, the team), a page that lists a table, one `collection` page that
  draws a record per address (`/blog/<slug>`, `/work/<slug>`), a Draft → Scheduled → Published
  life for a post that keeps the unpublished ones off every public surface, and a contact form whose
  messages land in a table the team answers from.
- It proves that a team leaving Webflow lands somewhere: the template scaffolds without its demo,
  says on each public list what fills it, takes a Webflow site's CMS collections and forms through
  `sovrium import`, and takes the pages of a Webflow code export once the template's own pages of
  the same name are out of the way.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That a
  gallery lists a table, a collection page resolves a slug or a row-level rule narrows a read is
  proven by the platform's own stories; here it is proven that this template wires them where its
  storyline needs them.
- There is no visual designer, no style panel, no interactions and no shop: the look is the template's `design` key, edited as a file. Two behaviours a team
  expects are platform capabilities this template needs, listed below, and the template uses
  the closest shipped equivalent meanwhile.

### Two kinds of story

- **US-TEMPLATE-WEBSITE-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-WEBSITE-002 to 014** go beyond the storyline, one story per area that has a
  criterion, one criterion per row. A row is one capability of its area: one the template does
  (level `a`) has a passing criterion asserting what it does; one the engine does but the template
  does not (level `b`) has a pending criterion (`test.fixme`) saying what the template must add; one
  the engine cannot do (level `c`) has no criterion and sits in the story's "Needs a capability"
  table. Each criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                             | Role   | Password                            |
| ----------------------------------- | ------ | ----------------------------------- |
| `mina.sato@kestrel-finch.example`   | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `jonah.reyes@kestrel-finch.example` | editor | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. `editor` is the template's own role (level 40). Visitors never need an account.

| Table        | Visitor                                        | Editor                                                           | Admin      |
| ------------ | ---------------------------------------------- | ---------------------------------------------------------------- | ---------- |
| posts        | reads Published only, never a draft's comments | reads every post, writes drafts, never sets Published, no delete | everything |
| case_studies | reads                                          | reads and edits, no delete                                       | everything |
| team         | reads                                          | reads and edits, no delete                                       | everything |
| services     | reads                                          | reads and edits, no delete                                       | everything |
| messages     | sends through the form, reads none             | reads and answers, no delete                                     | everything |

A message's brief is a file of the private `briefs` bucket: the team opens it, and a visitor is
answered as for a file that does not exist. A visitor writes no table through the records API;
the contact form is her only way in.

### Figures the seed must produce

| Figure          | Value                                                                                |
| --------------- | ------------------------------------------------------------------------------------ |
| Posts           | 6: 4 Published, `accessibility-audit` Scheduled (seed day + 7), `pricing-page` Draft |
| Featured post   | Shipping a calmer onboarding (`calmer-onboarding`, by Mina Sato, seed day − 3)       |
| Posts by author | Jonah Reyes 2 · Inès Morel 2 · Mina Sato 1 · Ruth Lindqvist 1                        |
| Case studies    | 6, three of them Featured: Tidewell Ferries, Northgate Clinic, Larder & Co           |
| Team            | 5 people                                                                             |
| Messages        | 5: 3 New, 2 Answered                                                                 |

Seeding loads the posts with their status as written; it does not run the `publish-scheduled`
automation.

---

## US-TEMPLATE-WEBSITE-001: Website

The storyline: the Kestrel & Finch studio site demo, end to end. (The title is the template's name so that this
story keeps mapping to `specs/templates/website/website.spec.ts`.)

**As a** studio or small company that wants to publish its website from a server of its own,
**I want to** scaffold the template, seed it, read the site as a visitor, send its contact form,
then sign in to publish a draft and answer the message, and start the same app empty and bring my
own Webflow site into it,
**so that** I can tell, without writing any configuration first, whether my site's content, forms
and pages survive the move.

**Status**: `[x]` Complete

### Storyline

1. **A visitor lands** — the home page: the hero, the three featured case studies, the three latest
   posts and one invitation to get in touch.
2. **They read** — a case study at its own address, the blog, and a post with its author's card;
   the scheduled post and the draft have no public address.
3. **They write in** — the contact form shows Message sent, and the message waits for the team as
   New.
4. **Mina publishes** — signed in, she finds the two unpublished posts, opens one in place, and
   publishes the draft: its address answers and the blog lists it.
5. **Jonah drafts and answers** — an editor, he writes a new post, which stays a Draft he reads
   behind the sign-in until Mina publishes it, finds the new messages under To answer and marks
   one Answered; he cannot publish a post or delete a message.
6. **My site lands** — the same template scaffolded without its demo says what fills each list,
   and a Webflow site's collections, forms and exported pages are imported into it.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                                                | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-WEBSITE-001        | The template validates and boots, its sign-in page names Kestrel & Finch, the home, work, blog, team and contact pages, the contact form and the RSS feed answer a visitor with no account, an unknown address answers 404, every team page sends an anonymous visitor to sign in, and the messages API refuses them     | ✅     |
| APP-TEMPLATE-WEBSITE-002        | Both seeded accounts, the admin and the editor, sign in and land on Posts, whose sidebar leads to the posts, the case studies, the team, the messages and back to the site                                                                                                                                               | ✅     |
| APP-TEMPLATE-WEBSITE-003        | The home page shows the hero, Selected work with the three featured case studies (Tidewell Ferries, Northgate Clinic, Larder & Co), From the blog with the three latest Published posts and neither unpublished one, and the closing call to action                                                                      | ✅     |
| APP-TEMPLATE-WEBSITE-004        | The work page lists the six case studies, a card opens the case study at /work/tidewell-ferries with its client and its result, and a slug no case study holds answers 404                                                                                                                                               | ✅     |
| APP-TEMPLATE-WEBSITE-005        | The blog lists the four Published posts; a post's page shows its title, its date as "6 November 2026" and its author's card; the scheduled post's and the draft's addresses answer 404; the records API lists the four Published posts to a visitor, and the feed carries neither unpublished title                      | ✅     |
| APP-TEMPLATE-WEBSITE-006        | The team page lists the five people of the studio                                                                                                                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-WEBSITE-007        | A signed-out visitor sends the contact form with a name, an email and a message, sees Message sent, and the message lands in the team's messages as New                                                                                                                                                                  | ✅     |
| APP-TEMPLATE-WEBSITE-008        | The admin's Posts grid lists the six posts with a count under its columns, a toolbar to search, filter by status, export, import and add, and a Views switcher whose Not published yet view keeps the scheduled post and the draft and whose By author view groups the rows; a row opens the post in a side sheet        | ✅     |
| APP-TEMPLATE-WEBSITE-009        | The admin sets the draft to Published, dated today: its address, which answered 404, shows the post, and the blog lists five posts                                                                                                                                                                                       | ✅     |
| APP-TEMPLATE-WEBSITE-010        | An editor reads all six posts, drafts included, adds a post that is filed as a Draft and cannot set it Published (404, it stays a Draft), answers a message but cannot delete it (404, the message stays), and finds the three New messages under To answer on the Messages page                                         | ✅     |
| APP-TEMPLATE-WEBSITE-011        | Scaffolded with --no-demo, the template carries no seed, validates and boots; the blog, work and team pages and both lists of the home page show their empty message with what fills them, the Posts grid is empty, and the contact form answers                                                                         | ✅     |
| APP-TEMPLATE-WEBSITE-012        | A Webflow site fetched with sovrium import fetch and imported into the empty scaffold with --write --apply --pages loads its three guide entries behind the sign-in; its code export is refused while the template's home and contact pages are declared, and once they are removed its About page and both forms answer | ✅     |
| APP-TEMPLATE-WEBSITE-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a Webflow site imported into it                                                                                                                                                                                                   | ✅     |

### Needs a capability

These rows are what the template cannot do yet because the platform cannot. The template uses the
closest shipped equivalent meanwhile. The first is recorded as DEC-1287; APP-TEMPLATE-WEBSITE-012
asserts its refusal only because the template's own migrate notes describe it.

| Gap                                                                                                                                                                                                                                          | What the template does meanwhile                                                                                                                                            | Capability needed                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| A page import has no way past a page-name clash: `--prefix` renames the imported tables and forms, not the pages, so a Webflow code export with a `home` or `contact` page cannot land in this template without editing `app.yaml` by hand   | `template.yaml`'s migrate step tells the reader to remove the template's `home` and `contact` pages from `app.yaml` first; its notes say a migrated page never replaces one | A way to land a clashing page: `--prefix` (or a page-specific option) renames the imported pages and their paths, or the import offers to replace |
| The `blog-cards` library block offers no filter and prints its date field as stored: a signed-in admin sees drafts in the home page's From the blog, and every card reads `2026-11-06` where the template's own pages read "6 November 2026" | Visitors, who are the home page's audience, see Published posts only through the table's row-level rule; the raw date stays                                                 | A `filter` parameter on the `blog-cards` block (or on any library block over a table), and a date format for its date field                       |

### Implementation Notes

- The spec boots `src/templates/website/app.yaml` itself and seeds it with
  `sovrium seed src/templates/website/app.yaml --today 2026-11-09` into a private data directory,
  so the featured post reads "6 November 2026" and the scheduled post's date is a week ahead.
- The Published-only rule is the table's `rowLevelPermissions.read`, which the admin bypasses and
  the editor is exempt from (`exemptRoles`); only the admin may write `status`, so an editor's
  post is filed as a Draft. The blog and post pages also filter on `status`, so a signed-in member
  of the team reading the blog sees what a visitor sees. The home page's latest posts have no such filter (the last row above), which is
  why the home criterion reads the page as a visitor.
- Criteria that write (the contact message, the published draft, the answered message) put the
  seed back afterwards, because several criteria share one booted app.
- The `publish-scheduled` automation runs on an hourly cron and `notify-new-message` sends an email
  that needs SMTP; neither is asserted: their triggers and actions are platform primitives, and a
  test environment has neither the hour nor an inbox.
- The import criterion uses the pinned capture of the Webflow sandbox site served by the fake
  vendor server, and the Harbour Studio code export the page-import specs pack; no spec calls
  Webflow. The CMS import adds a table per collection with a page to browse it (`--pages`), and its
  forms; the code export adds the `about`, `home` and `contact` pages and the `mooring-request`
  form its contact page holds.
- The toolbar's library block declares `role: toolbar`; the rendered page exposes it as a group
  named "Post controls", which is what the spec reads.

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- Template sources: `scripts/build/template-sources/overlays/website/`
- Library blocks: `src/templates/website/library/block/`
- Seed: `src/templates/website/seed/`, `seed/users.yaml` for the two accounts
- E2E spec: `specs/templates/website/website.spec.ts`

---

## US-TEMPLATE-WEBSITE-002: Content kept in tables

**As a** studio whose site content lives in collections,
**I want to** keep the posts, the case studies and the team as tables of typed fields, linked to each other, with their images in a bucket of their own,
**so that** every page of the site reads its content from one place I can edit.

**Status**: `[x]` Complete

**Area**: `DAT` · **E2E Spec**: `specs/templates/website/content-kept-in-tables.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                  | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-WEBSITE-013            | DAT-01 · the posts, case studies, team and messages are tables of typed fields, filled by the seed                                         | ✅     |
| APP-TEMPLATE-WEBSITE-014            | DAT-02 · a post is linked to its author and its tags, and its page shows the author read through the link                                  | ✅     |
| APP-TEMPLATE-WEBSITE-015            | DAT-03 · a post keeps a formatted body, a cover, a publish date and a Featured switch, and its page renders the body as headings and lists | ✅     |
| APP-TEMPLATE-WEBSITE-016            | DAT-04 · the covers are files of the template public bucket, which a visitor loads with no session                                         | ✅     |
| APP-TEMPLATE-WEBSITE-DAT-REGRESSION | The content tables hold what the public pages read                                                                                         | ✅     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/content-kept-in-tables.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-003: Lists of posts and search

**As a** visitor reading the studio site,
**I want to** find the posts and the work in lists that are filtered, sorted, split into pages and searchable,
**so that** I reach what interests me without scrolling through everything.

**Status**: `[x]` Complete

**Area**: `VEW` · **E2E Spec**: `specs/templates/website/lists-of-posts-and-search.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                              | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-017            | VEW-01 · the blog lists the published posts, the featured one first then the newest, and the home page the three featured case studies | ✅     |
| APP-TEMPLATE-WEBSITE-018            | VEW-02 · the blog shows six posts a page, and page 2 of its pager holds the seventh                                                    | ✅     |
| APP-TEMPLATE-WEBSITE-019            | VEW-03 · on /search, a word of a post body typed in Search the blog finds that post, and a word of the draft finds nothing             | ✅     |
| APP-TEMPLATE-WEBSITE-VEW-REGRESSION | A visitor finds the posts and the work through the lists                                                                               | ✅     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/lists-of-posts-and-search.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-004: Writing and publishing posts

**As a** person who writes for the studio site,
**I want to** edit a post in place, publish and unpublish it, schedule it, keep the work and the team current and export it all,
**so that** what the site says is always what the studio means to say, on the day it means to say it.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/website/writing-and-publishing-posts.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                            | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-020            | REC-01 · a post opens from the Posts grid in a side sheet, and a summary saved there is written to it                                                | ✅     |
| APP-TEMPLATE-WEBSITE-021            | REC-02 · a post set back to Draft leaves its address and the blog, and set Published again it returns                                                | ✅     |
| APP-TEMPLATE-WEBSITE-022            | REC-03 · publish-scheduled runs every hour and publishes a scheduled post once its date has come                                                     | ✅     |
| APP-TEMPLATE-WEBSITE-023            | REC-04 · an editor changes a case study, and the public page shows the change at once                                                                | ✅     |
| APP-TEMPLATE-WEBSITE-024            | REC-05 · Export CSV above the posts downloads posts.csv, holding every post                                                                          | ✅     |
| APP-TEMPLATE-WEBSITE-083            | REC-02 · the admin selects the draft and the scheduled post, presses Publish and confirms, and both go live at once; an editor is offered no Publish | ✅     |
| APP-TEMPLATE-WEBSITE-REC-REGRESSION | The team writes, publishes and exports the posts                                                                                                     | ✅     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/writing-and-publishing-posts.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-005: The contact form and messages

**As a** studio that wins its clients through its contact page,
**I want to** offer a contact form that asks the right questions, keeps every message for the team to answer, emails the studio and takes a brief as a file,
**so that** no message a visitor sends is ever lost or left unanswered.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/website/the-contact-form-and-messages.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                             | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-025            | FRM-01 · the contact form asks a name, an email, a company and what the visitor is working on, and refuses an answer without an email                                 | ✅     |
| APP-TEMPLATE-WEBSITE-026            | FRM-02 · a message sent through the form waits under To answer on the Messages page until the team marks it Answered                                                  | ✅     |
| APP-TEMPLATE-WEBSITE-027            | FRM-04 · a message sent through the form starts the email to the studio inbox, written in the studio name                                                             | ✅     |
| APP-TEMPLATE-WEBSITE-028            | FRM-03 · a visitor sends the contact form with a PDF brief, and the Messages grid and the message sheet of the team link to it by name, a link only the team can open | ✅     |
| APP-TEMPLATE-WEBSITE-090            | FRM-01 · once sent, the contact page shows Message sent in place of the form, so the same message cannot be sent again from it                                        | ✅     |
| APP-TEMPLATE-WEBSITE-094            | FRM-03 · the message sheet opens a brief sent through the form by the same signed download link the Messages grid draws, never the plain files address                | ✅     |
| APP-TEMPLATE-WEBSITE-FRM-REGRESSION | A visitor writes in, and the team reads and answers the message                                                                                                       | ✅     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/the-contact-form-and-messages.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-006: Sending events to other services

**As a** studio whose site feeds other tools,
**I want to** send each contact message and each publication to the services that need to know,
**so that** the CRM and the rest of our tools stay current without anyone copying a thing.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/website/sending-events-to-other-services.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                    | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-029            | AUT-01 · each contact message reaches the address in STUDIO_CRM_WEBHOOK_URL; without the variable the message is still filed, and the run says it skipped the CRM            | ✅     |
| APP-TEMPLATE-WEBSITE-030            | AUT-02 · each published post is announced to the address in SITE_WEBHOOK_URL; without the variable the post is still published, and the run says it skipped the announcement | ✅     |
| APP-TEMPLATE-WEBSITE-AUT-REGRESSION | The site tells other services what happened on it                                                                                                                            | ✅     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/sending-events-to-other-services.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-007: Pages, design and the site

**As a** studio publishing its site,
**I want to** have the home page, a page per post and case study, the studio colours and type, a phone layout, the metadata, the sitemap and the feed, and add the hosting, scripts, languages, redirects, shop and analytics a site grows into,
**so that** the site I publish is the one I designed, found by search engines and ready to grow.

**Status**: `[~]` Partial

**Area**: `APP` · **E2E Spec**: `specs/templates/website/pages-design-and-the-site.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                      | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-031            | APP-01 · an unknown address shows the not-found page, with a way back home and to the blog                                                                                                                                                     | ✅     |
| APP-TEMPLATE-WEBSITE-032            | APP-02 · each case study and post has a page of its own at its slug, and a post page links to the post published before it                                                                                                                     | ✅     |
| APP-TEMPLATE-WEBSITE-033            | APP-03 · the site carries no floating vendor badge, and the scaffold names BASE_URL, the address it is published on                                                                                                                            | ✅     |
| APP-TEMPLATE-WEBSITE-034            | APP-13 · the hero, the call to action and the not-found page are blocks of the app library, each placed on its page                                                                                                                            | ✅     |
| APP-TEMPLATE-WEBSITE-035            | APP-14 · the accent is the studio colour, and a dark system preference turns it to its dark variant                                                                                                                                            | ✅     |
| APP-TEMPLATE-WEBSITE-036            | APP-15 · on a phone the work page shows one case study per row, and its images load lazily                                                                                                                                                     | ✅     |
| APP-TEMPLATE-WEBSITE-037            | APP-16 · the pages set their text in the self-hosted Geist face and load no font from a font service                                                                                                                                           | ✅     |
| APP-TEMPLATE-WEBSITE-038            | APP-17 · the public pages run at the roomy density and the team pages at the cozy one                                                                                                                                                          | ✅     |
| APP-TEMPLATE-WEBSITE-039            | APP-19 · the site header leads to Work, Blog, Team and Contact, and a post page carries a breadcrumb back to the blog                                                                                                                          | ✅     |
| APP-TEMPLATE-WEBSITE-040            | APP-20 · a post page is titled after its post and described by its summary                                                                                                                                                                     | ✅     |
| APP-TEMPLATE-WEBSITE-041            | APP-21 · the sitemap lists the published posts and the case studies and leaves the unpublished posts and the utility pages out, and robots.txt points to it                                                                                    | ✅     |
| APP-TEMPLATE-WEBSITE-042            | APP-24 · the RSS feed at /feed.xml lists the four published posts, and a post page tells a feed reader where it is                                                                                                                             | ✅     |
| APP-TEMPLATE-WEBSITE-082            | APP-04 · the home page and a post page reach a visitor with Strict-Transport-Security, an enforced security policy that refuses framing, and no MIME sniffing                                                                                  | ✅     |
| APP-TEMPLATE-WEBSITE-044            | APP-05 · /preview asks a password and shows nothing of itself; a wrong one is refused, and the one in CLIENT_PREVIEW_PASSWORD opens Client preview                                                                                             | ✅     |
| APP-TEMPLATE-WEBSITE-045            | APP-06 · the site's own script runs on the public pages and fills the footer with the current year                                                                                                                                             | ✅     |
| APP-TEMPLATE-WEBSITE-046            | APP-07 · the template adds a project estimator component of its own to the contact page                                                                                                                                                        | ⏳     |
| APP-TEMPLATE-WEBSITE-047            | APP-09 · the template publishes an llms.txt that describes the studio and points to its blog                                                                                                                                                   | ✅     |
| APP-TEMPLATE-WEBSITE-048            | APP-10 · the template tells, in the scaffold notes, how to put a change on a preview address with sovrium preview before it goes live                                                                                                          | ⏳     |
| APP-TEMPLATE-WEBSITE-049            | APP-11 · the template tells, in the scaffold notes, how a change to the site is reviewed in a pull request before it goes live                                                                                                                 | ⏳     |
| APP-TEMPLATE-WEBSITE-050            | APP-12 · the template tells, in the scaffold notes, how to reuse its library blocks on another site                                                                                                                                            | ✅     |
| APP-TEMPLATE-WEBSITE-051            | APP-18 · the template animates the case study cards into view as the visitor scrolls                                                                                                                                                           | ⏳     |
| APP-TEMPLATE-WEBSITE-052            | APP-22 · the template marks each post page up as an Article in structured data                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-WEBSITE-053            | APP-23 · the template redirects the old /posts addresses of a Webflow site to /blog with a 301                                                                                                                                                 | ✅     |
| APP-TEMPLATE-WEBSITE-054            | APP-25 · the French blog lists each post by its French title and summary and links to it in English, a post being published in English only, the French work page draws no English industry, and a missing French address leads back in French | ✅     |
| APP-TEMPLATE-WEBSITE-055            | APP-26 · a post published in English gets its French summary from an AI step, read on the French blog                                                                                                                                          | ✅     |
| APP-TEMPLATE-WEBSITE-056            | APP-27 · the blog has a French address under /fr, the language switcher in the site header redraws it in French, and offers no French on a post published in English only                                                                      | ✅     |
| APP-TEMPLATE-WEBSITE-057            | APP-28 · the template adds a Services table and a page listing the studio offers                                                                                                                                                               | ✅     |
| APP-TEMPLATE-WEBSITE-058            | APP-30 · the template declares a Stripe connection to take a deposit for a project                                                                                                                                                             | ⏳     |
| APP-TEMPLATE-WEBSITE-059            | APP-32 · the template emails a visitor who writes in a confirmation from the studio                                                                                                                                                            | ✅     |
| APP-TEMPLATE-WEBSITE-060            | APP-33 · a visitor who accepts analytics opens the blog, and the admin reads /blog among the pages counted                                                                                                                                     | ✅     |
| APP-TEMPLATE-WEBSITE-061            | APP-35 · Google Tag Manager, its container set in the config, is not requested before consent and is once the visitor accepts all                                                                                                              | ✅     |
| APP-TEMPLATE-WEBSITE-084            | APP-17 · the work page lays the case studies out as a grid of three columns on a wide screen and one on a phone                                                                                                                                | ✅     |
| APP-TEMPLATE-WEBSITE-085            | APP-20 · a post page tells social networks its title and the site social card, and names its canonical address                                                                                                                                 | ✅     |
| APP-TEMPLATE-WEBSITE-091            | APP-25 · a post with no French title and not shown in French is on the English blog and on no French list or search, and the French blog leads to the English one                                                                              | ✅     |
| APP-TEMPLATE-WEBSITE-092            | APP-25 · a post, a case study, a service or a team member ticked Shown in French with a French field left empty is on its English list and not on its French one                                                                               | ✅     |
| APP-TEMPLATE-WEBSITE-093            | APP-27 · a visitor whose browser asks for French opens a post or a case study at its bare address and reads it in English, since it has no French page                                                                                         | ✅     |
| APP-TEMPLATE-WEBSITE-APP-REGRESSION | The site pages, its look and what it tells crawlers                                                                                                                                                                                            | ✅     |

### Needs a capability

| Row    | Capability                                    | Gap record |
| ------ | --------------------------------------------- | ---------- |
| APP-29 | A shopping cart and a checkout                | unrecorded |
| APP-31 | Tax calculation and shipping rules            | unrecorded |
| APP-34 | A/B tests and pages personalised per audience | unrecorded |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/pages-design-and-the-site.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-008: Keeping track of changes

**As a** admin of a site several people edit,
**I want to** know who changed which record of the site,
**so that** a change I did not expect has a name beside it.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/website/keeping-track-of-changes.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                      | Status |
| ----------------------------------- | ------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-WEBSITE-062            | COL-03 · the activity log tells the admin who changed which record of the site | ✅     |
| APP-TEMPLATE-WEBSITE-COL-REGRESSION | The changes to the site are kept with who made them                            | ✅     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/keeping-track-of-changes.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-009: Roles and access

**As a** admin who decides who may write what,
**I want to** give writers and editors different rights per table, keep the messages away from visitors and offer a second factor at sign-in,
**so that** each person can do their part of the site and nothing more.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/website/roles-and-access.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                              | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-063            | ACC-01 · two roles, admin and editor: the admin deletes a case study, an editor is answered 404 and it stays                                                           | ✅     |
| APP-TEMPLATE-WEBSITE-064            | ACC-02 · an editor writes the team, the tags, the services, the messages and draft posts, deletes nothing, and a visitor reads the site but no message                 | ✅     |
| APP-TEMPLATE-WEBSITE-065            | ACC-03 · on Your account, a member turns two-step sign-in on with her password and is shown the code to scan                                                           | ✅     |
| APP-TEMPLATE-WEBSITE-086            | ACC-02 · an editor writes a post in the Posts sheet: it is filed as a Draft he reads, he can set it Published neither there nor by the API, and the admin publishes it | ✅     |
| APP-TEMPLATE-WEBSITE-087            | ACC-02 · a visitor reads no draft or scheduled post: not in the list, not by its id, not at its address, not its comments                                              | ✅     |
| APP-TEMPLATE-WEBSITE-088            | ACC-02 · a visitor reads no message and no brief: the list, a message by its id and a brief file all answer as missing                                                 | ✅     |
| APP-TEMPLATE-WEBSITE-089            | ACC-02 · a visitor writes no table through the records API: every create, edit and delete is refused and nothing changes                                               | ✅     |
| APP-TEMPLATE-WEBSITE-ACC-REGRESSION | Each role does what the template allows it                                                                                                                             | ✅     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/roles-and-access.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-010: Administration

**As a** company running its site under its own rules,
**I want to** sign in with the company account, provision the people from our directory and read the activity and the settings from an API,
**so that** the site follows the same governance as the rest of our tools.

**Status**: `[~]` Partial

**Area**: `ADM` · **E2E Spec**: `specs/templates/website/administration.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                  | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-066            | ADM-01 · the template declares single sign-on, so the sign-in page offers to sign in with a company account                | ✅     |
| APP-TEMPLATE-WEBSITE-067            | ADM-02 · the template turns on provisioning, so an identity provider lists the people with a SCIM token                    | ✅     |
| APP-TEMPLATE-WEBSITE-068            | ADM-03 · the template tells, in the scaffold notes, how to read the activity log of the site from /api/activity            | ⏳     |
| APP-TEMPLATE-WEBSITE-069            | ADM-05 · the template tells, in the scaffold notes, how to read the settings and the people of the site from the admin API | ⏳     |
| APP-TEMPLATE-WEBSITE-ADM-REGRESSION | The site is governed the way a company asks                                                                                | ✅     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/administration.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-011: The API and AI clients

**As a** studio whose content is read by other channels and tools,
**I want to** let outside tools read the content with keys of their own, publish from the command line, open the site to AI clients and ask for consent before tracking,
**so that** the content is reachable everywhere it is needed, on our terms.

**Status**: `[~]` Partial

**Area**: `INT` · **E2E Spec**: `specs/templates/website/the-api-and-ai-clients.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                      | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-070            | INT-01 · on Your account, a member creates a key named for an outside tool, shown once, and the tool reads the posts with it                                                                   | ✅     |
| APP-TEMPLATE-WEBSITE-071            | INT-02 · the scaffold notes name /api/tables/posts/records, where any channel reads the four published posts with no account                                                                   | ✅     |
| APP-TEMPLATE-WEBSITE-072            | INT-03 · the template tells, in the scaffold notes, how to add a block from the Sovrium library with sovrium library add                                                                       | ⏳     |
| APP-TEMPLATE-WEBSITE-073            | INT-08 · the template tells, in the scaffold notes, how sovrium build writes the public pages for static hosting                                                                               | ⏳     |
| APP-TEMPLATE-WEBSITE-074            | INT-09 · the template tells, in the scaffold notes, how to publish the site from the command line with sovrium deploy                                                                          | ⏳     |
| APP-TEMPLATE-WEBSITE-075            | INT-10 · with MCP_ENABLED, which the scaffold names, an AI client signed in as the admin is offered the posts, the case studies, the team, the services and the inbox, as the admin reads them | ✅     |
| APP-TEMPLATE-WEBSITE-076            | INT-11 · the template asks a visitor consent before any tracking, with Refuse all and Accept all on the public pages                                                                           | ✅     |
| APP-TEMPLATE-WEBSITE-INT-REGRESSION | Other tools and AI clients reach the site content                                                                                                                                              | ✅     |

### Needs a capability

| Row    | Capability                               | Gap record |
| ------ | ---------------------------------------- | ---------- |
| INT-07 | Syncing components with a React codebase | unrecorded |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/the-api-and-ai-clients.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-012: AI for writing

**As a** person writing for the site,
**I want to** draft a summary with AI and ask an assistant how to do something on the site,
**so that** writing and running the site takes less of my time, with a provider I choose.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/website/ai-for-writing.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                          | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-WEBSITE-077           | AI-02 · Draft summary in a post's sheet writes the post's summary with AI from its body                            | ✅     |
| APP-TEMPLATE-WEBSITE-078           | AI-03 · the template adds an Assistant page behind the sign-in where the team asks how to do something on the site | ✅     |
| APP-TEMPLATE-WEBSITE-AI-REGRESSION | The AI help the template wires for writing                                                                         | ✅     |

### Needs a capability

| Row   | Capability                                           | Gap record |
| ----- | ---------------------------------------------------- | ---------- |
| AI-04 | Search and answer-engine audits with recommendations | unrecorded |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/ai-for-writing.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-013: Designs and starting points

**As a** person starting a site,
**I want to** bring a Figma design in and start another site from this one,
**so that** a new site never starts from a blank file.

**Status**: `[ ]` Not Started

**Area**: `BLD` · **E2E Spec**: `specs/templates/website/designs-and-starting-points.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                  | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-WEBSITE-079            | BLD-05 · the template tells, in the scaffold notes, how to bring a Figma design into the site with sovrium import                          | ⏳     |
| APP-TEMPLATE-WEBSITE-080            | BLD-06 · the template tells, in the scaffold notes, how to start another site from this one and where the other starting points are listed | ⏳     |
| APP-TEMPLATE-WEBSITE-BLD-REGRESSION | The scaffold says where a design and another site start from                                                                               | ⏳     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/designs-and-starting-points.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---

## US-TEMPLATE-WEBSITE-014: Backups and restoring

**As a** studio that cannot lose its site,
**I want to** back the site up on a schedule and restore it in one step,
**so that** a mistake or a broken server never costs us the site.

**Status**: `[ ]` Not Started

**Area**: `OPS` · **E2E Spec**: `specs/templates/website/backups-and-restoring.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                      | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-WEBSITE-081            | OPS-01 · the template tells, in the scaffold notes, how to back the site up every night and restore it with sovrium backup and sovrium restore | ⏳     |
| APP-TEMPLATE-WEBSITE-OPS-REGRESSION | The scaffold says how the site is backed up and brought back                                                                                   | ⏳     |

### Implementation References

- Template config: `src/templates/website/app.yaml`, `src/templates/website/config/`
- E2E spec: `specs/templates/website/backups-and-restoring.spec.ts` (helpers in `specs/templates/website/kestrel.ts`)

---
