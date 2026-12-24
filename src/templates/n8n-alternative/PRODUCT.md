# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that runs its own workflows on its own server: the account managers who work the leads and their tasks, and the admin who owns the workflows, reads their runs, decides the large projects and brings the old workflows across.

## Product Purpose

A design studio's lead desk: each lead scored, routed and qualified, big projects approved, failures caught.

Bramblewood: a small brand and web design studio answering the leads its website sends in,
through a contact form that calls a webhook and an enquiry form of its own. Each lead is
scored by a code step, handed to Sales, Partnerships or Self-serve by a switch, and
qualified or nurtured by a condition. A qualified one gets one scoping task per service it
asks for and goes to the studio's CRM; a Studio project of more than 20,000 euros waits for
the owner's go first. Nobody has claimed it fifteen minutes later? A sub-workflow chases it.
Booked calls are read from the booking page, a won client gets a project folder on the
studio's file server, the owner gets the week by email on Mondays, and every failed run is
caught and written where the team reads it.

## Capabilities and Constraints

- **Tables** (3): leads, tasks, failures
- **Pages** (11): overview (`/`), workflows (`/workflows`, admin), run history (`/runs`,
  admin), approvals (`/approvals`, admin), assistant (`/assistant`), leads (`/leads`), leads
  board (`/leads/board`), tasks (`/tasks`), failures (`/failures`), account (`/account`),
  sign-in
- **Forms** (1): enquiry (`/forms/enquiry`, public, two steps)
- **Automations** (12): in `leads/`, capture-lead, complete-lead, qualify-lead (called), claim-reminder, rescore-lead, push-to-crm, book-discovery-call, poll-bookings, open-project-folders; in `housekeeping/`, weekly-digest, log-failure, failure-to-chat (off until set up)
- **Connections** (4): slack (from the library), studio-crm, google-calendar (one per person), studio-files (SSH)
- **Agents** (1): lead-assistant, which reads the leads and their tasks
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of bramblewood is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named bramblewood. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
