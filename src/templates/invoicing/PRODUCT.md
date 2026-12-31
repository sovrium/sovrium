# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small business of one to ten people that invoices its own work: the owner, whoever prepares the papers, and the accountant who only needs to read.

## Product Purpose

Quotes, invoices, payments and supplier bills for a small business, with who owes what first.

Fernoise supplies plants to offices and looks after them. This is where its two people write
their quotes, turn them into invoices, note what has been paid, write the reminders and keep
the bills they receive. Everything is there in English and in French; each person picks a
language at the bottom of the menu. Change the name, keep the rest, and it is yours.

## Capabilities and Constraints

- **Tables** (12): my business, clients and suppliers, products, quotes and their lines, invoices (credit notes included) and their lines, payments, reminders, supplier bills, months, past invoices
- **Pages** (15): Who owes me (`/who-owes-me`), quotes and invoices with a page and a paper for
  each, supplier bills, the month, clients with a page for each, products, my business, sign-in,
  and the site's address, which sends each person to the page of their role
- **Forms** (7): new quote, new invoice, record a payment, file a bill, new client, new product,
  my business; all for people who are signed in
- **Automations** (24): a line filled from its product or given its usual tax, a quote sent,
  accepted or refused, an accepted quote invoiced whole, by a deposit or for the balance, an
  invoice made final and given its number, sent, emailed or corrected, a reminder written, sent
  or emailed, a bill paid, a month listed and prepared, a past invoice brought in, or paid
  since, and nightly-reset (idle unless `SOVRIUM_SELF_SEED=reset`)
- **Languages** (2): English and French, every word in `config/languages.yaml`
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of fernoise is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named fernoise. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
