# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A developer who needs a backend for a mobile app, a front-end or a script. Its callers are the members who sign up and reach only their own rows and their teams', a reviewer who reads every note, visitors who read public profiles, and the admin who reaches every row from the console.

## Product Purpose

The backend of a note-taking app: a REST API with owner-only rows, accounts anyone can open,
a private bucket, API keys and webhooks, with a developer page and a small web app in front.

Fieldbook: the backend of a fictional field-survey team's note-taking app. Profiles, notes and
teams behind the REST API the engine generates, accounts anyone can open (email, a link or
code by email, GitHub, single sign-on, a wallet, or as a guest), a rule that keeps each note with
the person who wrote it, a private bucket for attachments, webhooks in and out, and a landing
page at `/` with the calls to paste. The people of the team also read and write their notes at
`/notes`; the data is operated in the console at `/_admin`.

## Capabilities and Constraints

- **Tables** (4): profiles (anyone reads, each person writes their own), teams (formed by the admin,
  read by their members and the reviewer, names unique), notes (owner-only rows, also read by the note's team and the reviewer, searched
  by their words, with a word count, a team name and a `todo_notes` view), webhook_events (admin
  only, pruned nightly)
- **Pages** (9): home (`/`, the developer landing), login, sign-up, two-step, reset-password
  and reset-password-new (a forgotten password, once SMTP is set), notes (`/notes`), assistant
  (`/assistant`), account (`/account`, API keys and two-step sign-in)
- **Buckets** (1): attachments (private, images and PDFs up to 5 MB, each file its uploader's)
- **Automations** (6): record-event (a webhook signed in `X-Signature` that writes a row to
  webhook_events), note-created and copy-notes-to-warehouse (out to your endpoints, off until
  set), prune-webhook-events (nightly), welcome-profile (a profile per new account),
  summarise-note (an AI summary per note)
- **Agents** (1): field-assistant (answers from the notes the person asking may read)
- **Roles** (4): admin, member, reviewer (reads every note and the console, writes nothing),
  guest (tries the app with no address)
- **Singletons**: auth (sign-up open, nine ways in, API keys, two-step sign-in), design
- **PostgreSQL** (`app.postgres.yaml`): the same app plus a database function called over HTTP,
  a trigger, column types, an extension and a table read from another database

Every page, table and automation of fieldbook is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named fieldbook. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
