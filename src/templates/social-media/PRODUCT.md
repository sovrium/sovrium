# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

Somebody who posts a few times a week on two networks or more, plans in a spreadsheet and in notes today, and wants to keep the posts, the pictures and the history at home.

## Product Purpose

A place to prepare the posts of a small business: you publish by hand, it never publishes for you.

Marrowfern Nursery grows ferns and sells them at its gate. This is where its two people keep
their ideas, write each post once and adjust it for each network, plan the weeks ahead, and see
every morning what to publish. The app is connected to no network: you publish by hand, then tick
the post here. Everything is there in English and in French; each person picks a language at the
bottom of the menu. Change the name, keep the rest, and it is yours.

## Capabilities and Constraints

- **Tables** (5): networks, posts, versions (one post on one network), campaigns, agreements to be seen
- **Pages** (13): To publish (`/`) and one page for each post on each network, ideas, posts with a
  page for each, a new post, the calendar, what worked, agreements with a page for each, networks,
  campaigns, sign-in
- **Forms** (5): new idea, new post, new network, new agreement, new campaign; all for people who are signed in
- **Automations** (14): a new post named and dated, a version prepared for each network and kept up
  to date, the five questions, a post put on hold, cancelled or used again, a network ticked, left
  out or taken back, a post settled once every network is, the reminder of the evening before
  (needs `SMTP_*`), and nightly-reset (idle unless `SOVRIUM_SELF_SEED=reset`)
- **Languages** (2): English and French, every word in `config/languages.yaml`
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of marrowfern is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named marrowfern. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
