# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that sells: the people who call, visit and follow the deals, the assistant who answers the phone, and whoever keeps the books and only needs to read.

## Product Purpose

Contacts, companies, deals and calls for a small team, with today's work first.

Quillmoor Solar puts solar roofs on farm buildings and workshops. This is where its five
people keep whom they know, what was said, what each customer may buy and what to do next.
Everything is there in English and in French; each person picks a language at the bottom of
the menu. Change the company's name, keep the rest, and it is yours.

## Capabilities and Constraints

- **Tables** (7): companies, contacts, deals, tasks, activities (calls and meetings), enquiries, tags
- **Pages** (19): Today (`/today`), tasks, calls and meetings, contacts and companies with a page
  for each, deals as a board, a list and a calendar with a page for each, enquiries, figures,
  bring in a file, log a call, the bin (`/bin`, for an admin), sign-in, the thank-you page, and
  the site's address, which sends each person to the page of their role
- **Forms** (4): enquiry (`/forms/enquiry`), public, for your website; log a call, plan the next
  step and new deal, for the team
- **Automations** (13): a call filled with the person's company, a next step written on a call
  turned into a task, the date of a closed deal kept and cleared when it is taken up again, a
  deal closed by picking why it was lost, a won deal making its company a customer, a possible
  duplicate pointed out, a call to make for each enquiry, dropped with the enquiry, an enquiry
  turned into a contact and a deal, a person erased on request, a notice for a task given to someone, and nightly-reset (idle unless `SOVRIUM_SELF_SEED=reset`)
- **Languages** (2): English and French, every word in `config/languages.yaml`
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of quillmoor is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named quillmoor. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
