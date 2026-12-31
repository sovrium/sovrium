# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small business that looks for its own clients: the owner, and whoever writes to companies a few hours a week. No sales team, no training.

## Product Purpose

The people you would like as clients, the few words you write to each, and who answered.

Brindlecote Cycle Care repairs bicycles and offers companies a day of care on their premises.
This is where its two people keep whom to write to, prepare a short sequence of personal
messages and note the answers. The app prepares each message; a person reads it and sends it.
Everything is there in English and in French; each person picks a language at the bottom of
the menu. Change the company's name, keep the rest, and it is yours.

## Capabilities and Constraints

- **Tables** (9): companies, people, sequences, the messages of a sequence, people in a sequence, messages for each person, answers, do not contact, closed days
- **Pages** (16): Today (`/`), one message to read and send, people and companies with a page for
  each, add a person, the people silent for three years, sequences with a page for each, new
  sequence, choose people, do not contact, closed days, my mailbox, sign-in
- **Forms** (4): new sequence, one more message, a new person, and an answer, for the team
- **Automations** (22): everyone who comes in compared with "Do not contact", a refusal applied at
  once, three messages for a new sequence, a sequence turned on and paused, a person started, each
  message written with its day, the next one prepared, an answer that stops the rest and holds the
  messages for colleagues, one message sent when someone presses, and nightly-reset (idle unless
  `SOVRIUM_SELF_SEED=reset`). None sends anything by itself
- **Languages** (2): English and French, every word in `config/languages.yaml`
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of brindlecote is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named brindlecote. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
