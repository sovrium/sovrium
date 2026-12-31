# Backend template — the Wrenfield demo

> **Feature Area**: Templates - Backend
> **Config**: `src/templates/backend/app.yaml` (+ `config/`, `seed/`)
> **E2E Specs**: `specs/templates/backend/backend.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template backend` scaffolds the backend of an app, on its own server: four tables behind the REST API the engine generates, accounts anyone can
open, API keys, row rules that keep each note with the person who wrote it, a private bucket for
the files attached to notes, a webhook another system signs, and one public page at `/` that says
how to call it all. Everything else is the API, and the operator console where an admin reads the
data. This file is its behavioural contract: what a developer who scaffolds the template, with or
without its demo, must be able to do, with which call, and with which answer. Nothing here restates a pixel.

The demo is **Wrenfield**, a fictional note-taking app whose team uses the template as its backend.
Ines Moreau (admin) builds the backend; Sam Okafor and Priya Nair (members) use the app and share a
team, the river survey.

What the template proves, and what it deliberately does not:

- It proves a backend built from configuration: tables as a REST
  API, open sign-up, a key per script, an owner policy that hides every other person's rows, a
  public table anyone reads, a team that shares reading but not writing, a private bucket, and a
  small server-side function replaced by a signed webhook and two steps.
- It proves that a project leaving Supabase lands somewhere: the template scaffolds without its
  demo, and `sovrium init --from supabase:<url>` brings a project's tables, row-level policies,
  users and buckets beside the template's own.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That a
  row rule filters a list, that a key acts as its owner or that a webhook checks an HMAC is proven
  by the platform's own stories; here it is proven that this template wires them where its
  storyline needs them.
- There is no SQL editor, no stream of changes and no function to deploy. The tables are read in the operator console; a function becomes an automation with a webhook
  trigger.

### Two kinds of story

- **US-TEMPLATE-BACKEND-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-BACKEND-002 to 013** go beyond the storyline, one story per area (`DAT` to `OPS`),
  one criterion per row. A row is one capability of its area: one the template does (level `a`) has
  a passing criterion asserting what it does; one the engine does but the template does not (level
  `b`) has a pending criterion (`test.fixme`) saying what the template must add; one the engine cannot
  do (level `c`) has no criterion and sits in the story's "Needs a capability" table. Each
  criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area). The rows Sovrium rules out by
  product design (level `d`, DEC-1324) get no criterion, and the area `MOB` holds no row.

### The seeded accounts

| Account                         | Role     | Password                            |
| ------------------------------- | -------- | ----------------------------------- |
| `ines.moreau@wrenfield.example` | admin    | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `sam.okafor@wrenfield.example`  | member   | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `priya.nair@wrenfield.example`  | member   | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `marta.lind@wrenfield.example`  | reviewer | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is open: anyone opens an account with `POST /api/auth/sign-up/email` and becomes a member.
A member reads, edits and deletes only their own notes, and also reads the notes filed under a team
they belong to. Anyone, signed in or not, reads the profiles; each person writes only their own.
Only an admin reads the webhook events. A call that is not allowed answers 404. The reviewer (Marta Lind, the survey lead) reads every note and opens the console read-only, writes nothing, and has no profile and no note of her own, so the figures below do not change.

### Figures the seed must produce

| Figure          | Value                                                          |
| --------------- | -------------------------------------------------------------- |
| Records         | 3 profiles, 1 team, 6 notes, 2 webhook events                  |
| Notes by owner  | Sam 3 · Priya 2 · Ines 1                                       |
| Team notes      | 3 under the river survey: two of Sam's, one of Priya's         |
| What Sam reads  | 4 notes: his 3 and Priya's "Purple loosestrife along the bank" |
| What Ines reads | all 6 notes, as admin                                          |
| Public profiles | 3, read without a key: Ines, Sam O., Priya                     |

---

## US-TEMPLATE-BACKEND-001: Backend

The storyline: the Wrenfield backend demo, end to end. (The title is the template's name so that
this story keeps mapping to `specs/templates/backend/backend.spec.ts`.)

**As a** developer who needs a backend for a mobile app and wants to host it,
**I want to** scaffold the template, seed it, read its one page, open an account and mint a key,
see that each person reaches only their own rows, share a team's notes, attach a file in a private
bucket, receive a signed webhook, then start the same app empty and bring my own Supabase project
into it,
**so that** I can tell, without writing any configuration first, whether my tables, my rules and my
files survive the move.

**Status**: `[x]` Complete

### Storyline

1. **The landing** — Ines opens `/`: the base URL, how to open an account and get a key, the calls
   to list and create notes, the upload, who sees which rows, and the `sovrium client` command.
2. **An account and a key** — a new person signs up, mints a key, finds no note, and creates one
   that is theirs.
3. **Owner-only rows** — Sam's key lists his notes and his team's, never Ines's; one of hers asked
   for by its id answers 404, a call with no key 401, and a note created in his name by Priya is
   refused.
4. **A team** — Sam reads the note Priya filed under the river survey but cannot edit it; the team
   itself is hidden from anyone outside it.
5. **Public profiles** — a visitor with no key reads the three profiles; nobody edits another's.
6. **A file** — Sam uploads a sketch to the private bucket and puts it on a note; a visitor who asks
   for the file gets 404, Sam's key gets the file.
7. **A webhook** — a call signed with the shared secret writes an event and answers its id; a wrong
   signature answers 401; only an admin reads the events.
8. **My data lands** — the same template scaffolded without its demo serves its page over empty
   tables, and `sovrium init --from supabase:<url>` lands a project beside the template's tables.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                            | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-BACKEND-001        | The template validates and boots with its seed, and its one page answers a visitor with no session, headed Wrenfield API, with this server's own /api as the base URL and the key calls to paste                                     | ✅     |
| APP-TEMPLATE-BACKEND-002        | Anyone opens an account through the public sign-up and mints an API key; the new account lists no note, and the note it creates has it as owner and is the only one it reads                                                         | ✅     |
| APP-TEMPLATE-BACKEND-003        | A member's key lists their own notes and those of their teams and nobody else's; another person's note asked for by its id answers 404, a call without a key 401, and a note created in another person's name answers 404            | ✅     |
| APP-TEMPLATE-BACKEND-004        | A note filed under a team is read by the team's members but edited only by its owner (404 otherwise); a note kept outside the team stays its owner's; an account outside the team gets 404 on the team                               | ✅     |
| APP-TEMPLATE-BACKEND-005        | A visitor with no key reads the name and bio of the three public profiles, not their accounts; a member editing another person's profile gets 404 and changes nothing; a visitor's write is refused                                  | ✅     |
| APP-TEMPLATE-BACKEND-006        | A file uploaded to the private attachments bucket with a key answers 201 with its key, goes on a new note, and is returned to its owner's key; a visitor asking for it gets 404                                                      | ✅     |
| APP-TEMPLATE-BACKEND-007        | The events webhook, signed with the shared secret, writes one row and answers 201 with its id; a wrong signature answers 401 and writes nothing; a member reading the events gets 404                                                | ✅     |
| APP-TEMPLATE-BACKEND-008        | Scaffolded with --no-demo, the template carries no seed, validates and boots, its page answers headed Wrenfield API, and the public profiles list is empty                                                                           | ✅     |
| APP-TEMPLATE-BACKEND-009        | sovrium init --from supabase:<url> scaffolds the template without its demo and lands the project's tables, its owner policy as a row rule on the signed-in user, and its buckets beside the template's own, and the result validates | ✅     |
| APP-TEMPLATE-BACKEND-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a Supabase project brought in by init --from                                                                                                  | ✅     |

### Implementation Notes

- The spec boots `src/templates/backend/app.yaml` itself and seeds it with
  `sovrium seed src/templates/backend/app.yaml` into a private data directory, with local file
  storage under that directory and the webhook secret set in the server's environment.
- Every call is made the way the landing page tells a developer to: sign in, mint a key with
  `POST /api/auth/api-key/create`, and send it on `x-api-key`. The browser is used only for the
  page.
- Criteria that write (a new account, a note with an attachment, a webhook event) leave Sam's notes
  as the seed made them, because several criteria share one booted app: a new account writes only
  its own rows, and the note with the attachment is deleted afterwards.
- The import criterion builds a scratch database shaped like a Supabase project on the test
  PostgreSQL container, with a stand-in for its Storage API. No spec calls Supabase. None of the
  project's tables is named like one of the template's, so they land under their own names.

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- Seed: `src/templates/backend/seed/`, `seed/users.yaml` for the three accounts
- E2E spec: `specs/templates/backend/backend.spec.ts`

---

## US-TEMPLATE-BACKEND-002: Tables, files and the database

**As a** developer moving the backend of an app to a server of my own,
**I want to** keep my tables with their keys, foreign keys and column types, a schema written as files, a private bucket of files with its rules, and the constraints, views, rules, roles, secrets and image sizes my project uses,
**so that** the data my app depends on keeps its shape and its guarantees.

**Status**: `[x]` Complete

**Area**: `DAT` · **E2E Spec**: `specs/templates/backend/tables-files-and-the-database.spec.ts`

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                     | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-011               | DAT-02 · four tables, profiles, teams, notes and webhook events, each row under a key of its own                                                                                              | ✅     |
| APP-TEMPLATE-BACKEND-012               | DAT-03 · a note points at its team, and a note pointing at no team is refused                                                                                                                 | ✅     |
| APP-TEMPLATE-BACKEND-013               | DAT-04 · a note keeps a title, a body, several tags, an owner and its created and updated times                                                                                               | ✅     |
| APP-TEMPLATE-BACKEND-014               | DAT-13 · the schema is written as one file per table, which the app validates and migrates from                                                                                               | ✅     |
| APP-TEMPLATE-BACKEND-015               | DAT-15 · the private attachments bucket takes an image from a signed-in member and refuses a wrong file type or a visitor                                                                     | ✅     |
| APP-TEMPLATE-BACKEND-016               | DAT-16 · the bucket grants upload and download to every signed-in person, by role                                                                                                             | ✅     |
| APP-TEMPLATE-BACKEND-017               | DAT-05 · the template keeps team names unique, refuses a negative water depth on a note by a check, and the engine indexes the notes the way the app reads them                               | ✅     |
| APP-TEMPLATE-BACKEND-018               | DAT-06 · the template adds a todo_notes view, and Sam reads through it only the notes tagged todo that his rules let him read                                                                 | ✅     |
| APP-TEMPLATE-BACKEND-019               | DAT-08 · the template trims the title of a note in the database, by a trigger run before each insert and update                                                                               | ✅     |
| APP-TEMPLATE-BACKEND-020               | DAT-10 · the template adds a reviewer role, Marta, who reads every note and writes none                                                                                                       | ✅     |
| APP-TEMPLATE-BACKEND-021               | DAT-12 · the template keeps a member outside service token on the profile, encrypted in the database and never read back                                                                      | ✅     |
| APP-TEMPLATE-BACKEND-022               | DAT-18 · the template names a thumb image preset, and an attachment comes back resized under that name                                                                                        | ✅     |
| APP-TEMPLATE-BACKEND-090               | DAT-11 · run on PostgreSQL, the template reads the survey sites of the older archive database of the team in place, as the archive_sites table, once its port and TLS are set for the archive | ✅     |
| APP-TEMPLATE-BACKEND-091               | DAT-09 · run on PostgreSQL, the template installs the citext extension and keeps display names in it, so a name is found whatever its case                                                    | ✅     |
| APP-TEMPLATE-BACKEND-092               | DAT-14 · the template tells, in its own notes, how to place its tables in OrioleDB with DATABASE_TABLE_ACCESS_METHOD on a server that provides it                                             | ✅     |
| APP-TEMPLATE-BACKEND-094               | DAT-07 · the template declares a database function counting a team notes, which the admin calls over HTTP and a member or a visitor cannot                                                    | ✅     |
| APP-TEMPLATE-BACKEND-095               | DAT-04 · run on PostgreSQL, a note keeps the phone own reference in a uuid column, and a reference that is not one is refused                                                                 | ✅     |
| APP-TEMPLATE-BACKEND-096               | DAT-16 · the template lets a file of the attachments bucket be downloaded only by the person who stored it, the reviewer and the admin                                                        | ✅     |
| APP-TEMPLATE-BACKEND-DAT-REGRESSION    | The tables, the files and the database as the template declares them                                                                                                                          | ✅     |
| APP-TEMPLATE-BACKEND-DAT-PG-REGRESSION | The database objects of the PostgreSQL entry file                                                                                                                                             | ✅     |

### Needs a capability

| Row    | Capability                                     | Gap record |
| ------ | ---------------------------------------------- | ---------- |
| DAT-17 | Resumable and multipart uploads of large files | unrecorded |
| DAT-19 | Reaching the buckets with an S3 client         | unrecorded |
| DAT-20 | Analytics buckets                              | unrecorded |
| DAT-21 | Vector buckets                                 | unrecorded |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/tables-files-and-the-database.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-003: Browsing and querying rows

**As a** developer who reads the data of the app,
**I want to** browse the rows of each table, and filter, order, page and search them through the API,
**so that** I find a row and build a screen on it without writing SQL.

**Status**: `[x]` Complete

**Area**: `VEW` · **E2E Spec**: `specs/templates/backend/browsing-and-querying-rows.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                           | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-023            | VEW-01 · the admin browses the rows of each table in the console                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-BACKEND-024            | VEW-02 · a client orders, pages and filters the notes it may read through the API                                                                                                                                                   | ✅     |
| APP-TEMPLATE-BACKEND-025            | VEW-03 · the template indexes the body of the notes for full-text search, so the q=silt call the landing shows finds the culvert note, a word or the start of one finds the note, a fragment does not, and the row rules still hold | ✅     |
| APP-TEMPLATE-BACKEND-097            | VEW-01 · the template adds a Notes page where a member browses the notes she may read in a grid, narrows them by tag, sorts and searches them, and reads each team by its name                                                      | ✅     |
| APP-TEMPLATE-BACKEND-098            | VEW-02 · a client reads the notes with their team nested in the same answer, and the landing gives that call                                                                                                                        | ✅     |
| APP-TEMPLATE-BACKEND-VEW-REGRESSION | Rows are browsed and queried as the template wires them                                                                                                                                                                             | ✅     |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/browsing-and-querying-rows.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-004: Editing rows

**As a** developer who writes the data of the app,
**I want to** insert, edit and delete rows as their owner allows, and keep computed columns beside them,
**so that** the writes my app makes are no harder than before the move.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/backend/editing-rows.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                          | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-026            | REC-01 · a member inserts, edits and deletes a note of their own, and the admin sees it in the console                                             | ✅     |
| APP-TEMPLATE-BACKEND-027            | REC-02 · the template computes a word count from each note body and reads the team name through the note link, both kept current as a note changes | ✅     |
| APP-TEMPLATE-BACKEND-099            | REC-01 · on the Notes page a member adds a note, edits and deletes her own in its sheet, and a change to a team note she did not write is refused  | ✅     |
| APP-TEMPLATE-BACKEND-REC-REGRESSION | Rows are written as the template allows                                                                                                            | ✅     |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/editing-rows.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-005: Functions, webhooks and schedules

**As a** developer whose backend reacts to events,
**I want to** run a function on a signed request, call a webhook when a row changes, run jobs on a schedule, and react to a new account,
**so that** the logic around my data runs on my own server.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/backend/functions-webhooks-and-schedules.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                  | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-028            | AUT-01 · the signed record-event function writes a row and answers 201 with its id                                                                         | ✅     |
| APP-TEMPLATE-BACKEND-029            | AUT-03 · the template posts each new note to the service NOTES_WEBHOOK_URL names                                                                           | ✅     |
| APP-TEMPLATE-BACKEND-030            | AUT-04 · the template prunes the webhook events older than 90 days every night at 03:00, and a run started by the admin succeeds and keeps the recent ones | ✅     |
| APP-TEMPLATE-BACKEND-031            | AUT-06 · the template writes a profile for each new account as it signs up                                                                                 | ✅     |
| APP-TEMPLATE-BACKEND-AUT-REGRESSION | The function the template declares runs as wired                                                                                                           | ✅     |

### Needs a capability

| Row    | Capability             | Gap record |
| ------ | ---------------------- | ---------- |
| AUT-05 | Durable message queues | unrecorded |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/functions-webhooks-and-schedules.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-006: Domains and file delivery

**As a** developer who serves the API to the world,
**I want to** serve the API on my own domain or a subdomain of it, and deliver the files through a CDN,
**so that** my clients reach the backend at an address that is mine, quickly.

**Status**: `[~]` Partial

**Area**: `APP` · **E2E Spec**: `specs/templates/backend/domains-and-file-delivery.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                  | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-BACKEND-032            | APP-01 · the template tells, in its own notes, how to serve the API on the team own domain | ⏳     |
| APP-TEMPLATE-BACKEND-033            | APP-02 · the template tells, in its own notes, how to give the API a subdomain of its own  | ⏳     |
| APP-TEMPLATE-BACKEND-APP-REGRESSION | Domains and file delivery, once the template declares them                                 | ⏳     |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/domains-and-file-delivery.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-007: Live changes and presence

**As a** developer of an app that updates live,
**I want to** receive the changes of a table as they happen, filtered by the row rules, and know who is online,
**so that** the app on every screen stays current without polling.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/backend/live-changes-and-presence.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                              | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-BACKEND-035            | COL-01 · a member subscribed to the notes receives the inserts their rule lets them read, and no other | ✅     |
| APP-TEMPLATE-BACKEND-036            | COL-03 · the Notes page shows each member who else has it open, and drops a person who leaves          | ✅     |
| APP-TEMPLATE-BACKEND-COL-REGRESSION | Live changes as the template wires them                                                                | ✅     |

### Needs a capability

| Row    | Capability                                      | Gap record |
| ------ | ----------------------------------------------- | ---------- |
| COL-02 | Messages broadcast between clients on a channel | unrecorded |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/live-changes-and-presence.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-008: Accounts, sign-in and row rules

**As a** developer whose app has accounts,
**I want to** let anyone open an account, sign people in every way my app needs, keep each row with its owner by rules, and hand out keys for clients and servers,
**so that** the people of my app sign in as before and see only their own rows.

**Status**: `[~]` Partial

**Area**: `ACC` · **E2E Spec**: `specs/templates/backend/accounts-sign-in-and-row-rules.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                        | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-BACKEND-037            | ACC-01 · anyone opens an account with an email and a password of eight or more, resets a forgotten password from the sign-in page through the mailed link, and changes the email                                                                 | ✅     |
| APP-TEMPLATE-BACKEND-038            | ACC-11 · the row rules keep each note with its owner and its team: a member reads the team note, writes only their own, cannot hand a note to someone else or change a team, and the reviewer reads each note with its team named                | ✅     |
| APP-TEMPLATE-BACKEND-039            | ACC-13 · a key minted on a session reads as its owner, and a call without a valid key is 401                                                                                                                                                     | ✅     |
| APP-TEMPLATE-BACKEND-040            | ACC-19 · the admin finds every account in the console, and a member is kept out of it                                                                                                                                                            | ✅     |
| APP-TEMPLATE-BACKEND-041            | ACC-02 · the template signs people in with a link mailed to them and with a six-digit code mailed to them                                                                                                                                        | ✅     |
| APP-TEMPLATE-BACKEND-042            | ACC-04 · with its GitHub variables set, the template sign-in page offers Continue with GitHub, which leaves for GitHub                                                                                                                           | ✅     |
| APP-TEMPLATE-BACKEND-043            | ACC-07 · with the Auth0 variables set, the template sign-in page offers Continue with Auth0, an OpenID Connect provider for a team whose people live in Auth0                                                                                    | ✅     |
| APP-TEMPLATE-BACKEND-044            | ACC-08 · once the operator puts her provider address in place of the example one, the template signs a person in through the team own OpenID Connect provider                                                                                    | ✅     |
| APP-TEMPLATE-BACKEND-045            | ACC-09 · on her own account page a member turns on two-step sign-in with an authenticator app, her next password sign-in asks for its code, and the code page with no sign-in waiting leads back to the sign-in page                             | ✅     |
| APP-TEMPLATE-BACKEND-046            | ACC-10 · with its SAML variables set, the template serves the metadata a client company identity provider needs, and its sign-in page offers Sign in with your company                                                                           | ✅     |
| APP-TEMPLATE-BACKEND-047            | ACC-12 · another service reads the public keys that sign the app tokens at the address its discovery document names                                                                                                                              | ✅     |
| APP-TEMPLATE-BACKEND-048            | ACC-14 · the template mails its own reset message in the name of Wrenfield through the operator SMTP server                                                                                                                                      | ✅     |
| APP-TEMPLATE-BACKEND-049            | ACC-17 · another app finds where to sign its users in with Wrenfield accounts in the OpenID discovery document                                                                                                                                   | ✅     |
| APP-TEMPLATE-BACKEND-050            | ACC-18 · the template tells, in its own notes, how a Next.js or SvelteKit app keeps the session on its server                                                                                                                                    | ⏳     |
| APP-TEMPLATE-BACKEND-083            | ACC-15 · the template keeps one session per account, so a sign-in on a second device ends the first, ends a session left unused for 30 minutes, and tells in its own notes how to refuse breached passwords with SOVRIUM_BREACHED_PASSWORDS_FILE | ✅     |
| APP-TEMPLATE-BACKEND-084            | ACC-05 · the template lets a visitor try Wrenfield as a guest, with no address, and a sign-up from that guest session keeps the same account and the notes she wrote                                                                             | ✅     |
| APP-TEMPLATE-BACKEND-085            | ACC-03 · once the operator sets its SMS gateway and uncomments the phone strategy it ships, the template signs a person in with a code texted to her phone, only to the calling codes it names                                                   | ✅     |
| APP-TEMPLATE-BACKEND-093            | ACC-06 · with BASE_URL set, the template prepares a single-use nonce for an Ethereum or a Solana wallet sign-in, and its environment example names BASE_URL                                                                                      | ✅     |
| APP-TEMPLATE-BACKEND-100            | ACC-13 · on her own account page a member creates a named API key, shown once, which reads as her until she revokes it                                                                                                                           | ✅     |
| APP-TEMPLATE-BACKEND-101            | ACC-17 · another app registered by the admin signs a Wrenfield member in through Wrenfield and reads who she is                                                                                                                                  | ✅     |
| APP-TEMPLATE-BACKEND-ACC-REGRESSION | The accounts and the row rules the template declares                                                                                                                                                                                             | ✅     |

### Needs a capability

| Row    | Capability                       | Gap record |
| ------ | -------------------------------- | ---------- |
| ACC-16 | A CAPTCHA on sign-in and sign-up | unrecorded |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/accounts-sign-in-and-row-rules.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-009: Operating and monitoring the backend

**As a** person who runs the backend in production,
**I want to** read who changed what and who signed in, watch the runs, keep the data where I host it, and give the console, the logs, the metrics and the network the controls my company needs,
**so that** the backend is run and audited as the company requires.

**Status**: `[~]` Partial

**Area**: `ADM` · **E2E Spec**: `specs/templates/backend/operating-and-monitoring-the-backend.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                           | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-051            | ADM-04 · the activity log names the member who changed a note                                                                                       | ✅     |
| APP-TEMPLATE-BACKEND-052            | ADM-05 · the admin reads when and how each account last signed in, and its open sessions                                                            | ✅     |
| APP-TEMPLATE-BACKEND-053            | ADM-06 · a webhook call leaves a run the admin reads in the console, beside its overview                                                            | ✅     |
| APP-TEMPLATE-BACKEND-054            | ADM-12 · the rows and the files stay in the directories of the host that runs the app                                                               | ✅     |
| APP-TEMPLATE-BACKEND-055            | ADM-02 · the reviewer role opens the console read-only: Marta reads the notes and the accounts there, changes nothing, and a member stays out       | ✅     |
| APP-TEMPLATE-BACKEND-056            | ADM-03 · the template tells, in its own notes, how the admins sign in to the console with single sign-on                                            | ⏳     |
| APP-TEMPLATE-BACKEND-057            | ADM-07 · the template tells, in its own notes, how to send its logs and traces to the team own tools                                                | ⏳     |
| APP-TEMPLATE-BACKEND-058            | ADM-08 · the template tells, in its own notes, where its metrics go                                                                                 | ⏳     |
| APP-TEMPLATE-BACKEND-059            | ADM-10 · the template tells, in its own notes, how to keep the API to known addresses behind a firewall                                             | ⏳     |
| APP-TEMPLATE-BACKEND-061            | ADM-15 · the template tells, in its own notes, how an MCP client signs in through the company identity provider                                     | ⏳     |
| APP-TEMPLATE-BACKEND-086            | ADM-09 · the template's configuration gets no high finding from sovrium advise, and its notes say to run sovrium advise --strict before each deploy | ✅     |
| APP-TEMPLATE-BACKEND-087            | ADM-13 · the template tells, in its own notes, how to add read replicas with DATABASE_READ_REPLICA_URLS                                             | ⏳     |
| APP-TEMPLATE-BACKEND-088            | ADM-14 · the template tells, in its own notes, how to size the connection pool with DATABASE_POOL_MAX                                               | ⏳     |
| APP-TEMPLATE-BACKEND-ADM-REGRESSION | The backend is operated and watched as the template ships it                                                                                        | ✅     |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/operating-and-monitoring-the-backend.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-010: The API, clients and MCP

**As a** developer who builds a front-end or a tool on the backend,
**I want to** call a REST API made from my tables, read its documentation, generate a typed client and types, let an AI agent in over MCP, and manage and migrate the backend from the command line,
**so that** every client I write talks to the backend the way it did.

**Status**: `[~]` Partial

**Area**: `INT` · **E2E Spec**: `specs/templates/backend/the-api-clients-and-mcp.spec.ts`

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                 | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-062               | INT-01 · the notes answer a REST API made from their table: create, read, update and delete                                                                               | ✅     |
| APP-TEMPLATE-BACKEND-063               | INT-03 · the API documents every table to the admin, and the landing links its reference and its OpenAPI document                                                         | ✅     |
| APP-TEMPLATE-BACKEND-064               | INT-05 · sovrium client writes the typed TypeScript client of the template tables                                                                                         | ✅     |
| APP-TEMPLATE-BACKEND-065               | INT-06 · sovrium types writes the types of the configuration into the scaffold                                                                                            | ✅     |
| APP-TEMPLATE-BACKEND-066               | INT-08 · turned on, the MCP server asks an AI client for a key, and the notes table declares no AI-only key, so an assistant reaches the notes as the key holder would    | ✅     |
| APP-TEMPLATE-BACKEND-067               | INT-07 · the template tells, in its own notes, what the admin API reads and how to call it                                                                                | ⏳     |
| APP-TEMPLATE-BACKEND-068               | INT-09 · the template tells, in its own notes, how to plan and apply a schema change with sovrium migrate                                                                 | ⏳     |
| APP-TEMPLATE-BACKEND-069               | INT-13 · the template copies each note created, changed or deleted to the analytics warehouse ingest address NOTES_WAREHOUSE_URL names                                    | ✅     |
| APP-TEMPLATE-BACKEND-102               | INT-01 · run on PostgreSQL, the REST API calls the template database function, reads a declared view and nests each note team, all over HTTP under the caller role        | ✅     |
| APP-TEMPLATE-BACKEND-103               | INT-03 · the landing gives a visitor a call to paste for each of the four tables and links the generated reference only for an admin, who opens it with every table in it | ✅     |
| APP-TEMPLATE-BACKEND-INT-REGRESSION    | The API, its clients and MCP as the template ships them                                                                                                                   | ✅     |
| APP-TEMPLATE-BACKEND-INT-PG-REGRESSION | The API over the PostgreSQL entry file                                                                                                                                    | ✅     |

### Needs a capability

| Row    | Capability                                         | Gap record |
| ------ | -------------------------------------------------- | ---------- |
| INT-02 | A GraphQL API made from the schema                 | unrecorded |
| INT-04 | Direct database connections from any client or ORM | unrecorded |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/the-api-clients-and-mcp.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-011: AI over the notes

**As a** developer adding AI to the app,
**I want to** give coding agents the skills to change the backend, store the notes for search by meaning, keep that knowledge current, answer from it and reach the AI providers I choose,
**so that** the AI features of my app run against my own data and my own provider.

**Status**: `[~]` Partial

**Area**: `AI` · **E2E Spec**: `specs/templates/backend/ai-over-the-notes.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                  | Status |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-070              | AI-06 · the scaffold carries the Agent Skills a coding agent reads, and its notes say how to refresh them                                                  | ✅     |
| APP-TEMPLATE-BACKEND-071              | AI-02 · run on PostgreSQL, the Field assistant holds the notes as vectors and reaches a note by its meaning, from a question that shares none of its words | ⏳     |
| APP-TEMPLATE-BACKEND-072              | AI-03 · run on PostgreSQL, a note written or changed is embedded again for the assistant without anyone rebuilding anything                                | ⏳     |
| APP-TEMPLATE-BACKEND-073              | AI-04 · run on PostgreSQL, a member asks the Field assistant about the notes, and it answers from the notes she may read and none other                    | ✅     |
| APP-TEMPLATE-BACKEND-074              | AI-05 · the template writes a summary on each new note through the AI provider the instance is configured with                                             | ✅     |
| APP-TEMPLATE-BACKEND-AI-REGRESSION    | The AI the template ships for coding agents                                                                                                                | ✅     |
| APP-TEMPLATE-BACKEND-AI-PG-REGRESSION | The Field assistant over the notes, on PostgreSQL                                                                                                          | ✅     |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/ai-over-the-notes.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-012: Starting, developing and deploying

**As a** developer starting and shipping the backend,
**I want to** start from a template, self-host it with its console, preview a change, develop on my machine and deploy from CI,
**so that** the way I build and ship the backend stays as simple as it was.

**Status**: `[~]` Partial

**Area**: `BLD` · **E2E Spec**: `specs/templates/backend/starting-developing-and-deploying.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                      | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-075            | BLD-05 · sovrium templates lists the template, which scaffolds with its demo or empty                          | ✅     |
| APP-TEMPLATE-BACKEND-076            | BLD-09 · the self-hosted app ships its console for the admin, and the scaffold says how a container listens    | ✅     |
| APP-TEMPLATE-BACKEND-078            | BLD-07 · the template tells, in its own notes, how to run the backend on the developer machine with fresh data | ⏳     |
| APP-TEMPLATE-BACKEND-079            | BLD-08 · the template tells, in its own notes, how to deploy it from the team CI                               | ⏳     |
| APP-TEMPLATE-BACKEND-BLD-REGRESSION | The template starts, and runs where it is hosted                                                               | ✅     |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/starting-developing-and-deploying.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)

---

## US-TEMPLATE-BACKEND-013: Importing, exporting and backups

**As a** person responsible for the data,
**I want to** load data from files, take the whole backend away and back it up every day,
**so that** the data is never stuck or lost.

**Status**: `[~]` Partial

**Area**: `OPS` · **E2E Spec**: `specs/templates/backend/importing-exporting-and-backups.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                   | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-BACKEND-080            | OPS-01 · the template ships a CSV of field notes, which a member loads into the notes as her own, and its Notes page offers the same import | ✅     |
| APP-TEMPLATE-BACKEND-081            | OPS-02 · the template tells, in its own notes, how to take the whole backend away and restore it elsewhere                                  | ⏳     |
| APP-TEMPLATE-BACKEND-082            | OPS-03 · the template tells, in its own notes, how to run a backup every day                                                                | ⏳     |
| APP-TEMPLATE-BACKEND-OPS-REGRESSION | The data comes in and goes out, once the template says how                                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/backend/app.yaml`, `src/templates/backend/config/`
- E2E spec: `specs/templates/backend/importing-exporting-and-backups.spec.ts` (helpers in `specs/templates/backend/wrenfield.ts`)
