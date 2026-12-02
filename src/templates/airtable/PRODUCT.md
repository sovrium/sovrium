# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that keeps its work in linked tables: the members who add and edit records, and the admin who also deletes them, imports the old data and shapes the views.

## Product Purpose

Linked tables for a small team: grids, boards, calendars, galleries, a form.

Fernhill & Co: the accounts, deals and posts of a small wholesale bakery, as six linked
tables. Each table has a grid with saved views, totals and a drawer that opens a record in
place; the deals and posts also have a board, a calendar and a gallery; an overview page
adds up the pipeline; and a public form turns a stranger's request into a record.

## Capabilities and Constraints

- **Tables** (6): companies, contacts, deals, tasks, posts, inquiries
- **Pages** (27): the overview (`/overview`), a grid per table, company cards, delivery groups
  and a map, the deals board, close dates, timeline and trash, a step-by-step new deal
  (`/deals/new`), all tasks, my tasks and the task plan, the posts calendar, board and gallery,
  an assistant, sign-in, the site's address that sends each role to its page (`/`) and the
  terms of use (`/terms`); and three outside the team's sidebar: the public stockist list
  (`/stockists`), the stockists' own portal (`/portal`) and the form's thank-you page
- **Forms** (3): stockist (`/forms/stockist`), public, writes into inquiries; call log
  (`/forms/call-log`) and new deal, for the team
- **Automations** (19): a follow-up task for each inquiry (a visit in Lyon, a call elsewhere),
  a notice and a Monday pipeline digest to `SALES_INBOX`, tasks for won, moved and negotiated
  deals, a won deal making its company a customer and a lost deal clearing its open tasks,
  comments, mentions, a website webhook, the Ask for a reference and Mark won buttons, a
  script that closes stale leads, a deal sheet filed as a PDF, a delayed follow-up, a reply
  drafted by AI (idle until `AI_PROVIDER` is set), each deal sent to `FERNHILL_WEBHOOK_URL`,
  and nightly-reset (idle unless `SOVRIUM_SELF_SEED=reset`)
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of fernhill is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named fernhill. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
