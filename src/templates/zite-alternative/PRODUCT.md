# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that lends equipment to its own people and hires it to others: the crew who borrow cameras and microphones for a shoot, the productions that hire kit by the day, and the equipment manager who approves the loans, chases the late returns and owns the import of the old data.

## Product Purpose

Equipment loans in linked tables you host yourself: a loan board, a catalogue, an assistant.

Fieldnote Studios: the camera, lens, audio and lighting kit of a small production company, as
four linked tables on your own server. The crew borrow it: a grid and a drawer per table, a
catalogue of the kit, a loan board where an admin approves a request or marks a return while
the automations stamp the times and email the borrower, a "My loans" page per borrower, and an
assistant. Outside productions hire it: a public hire catalogue, an account they open
themselves, and a page of their own hires, where they read only what they asked for.

## Capabilities and Constraints

- **Tables** (4): locations, crew, equipment, loans
- **Pages** (16): a routing page (`/`), the overview (`/overview`), my loans, a grid per
  table, the equipment catalogue, the loan board, the late returns, request gear, the
  assistant, sign-in, sign-up, the public hire catalogue (`/hire`) and a client's hires
  (`/hire/mine`)
- **Forms** (2): request-gear (the team asks for a loan) and request-hire (a client asks for
  a hire), both writing into loans
- **Agents** (1): kit-assistant, used by the Assistant page
- **Automations** (9): stamp-check-out and stamp-return (date a loan when its status moves),
  loan-approved-email (emails the crew member and notifies the requester), kit-scanned (the
  cage scanner's webhook), loan-to-chat (posts each loan change to the studio chat),
  remind-late (admin only, a button on Late returns), loan-slip (a PDF), hire-checkout (a
  payment link), nightly-reset (idle unless `SOVRIUM_SELF_SEED=reset`)
- **Connections** (1): stripe (hire payment links)
- **Roles**: admin, member, client; one group, Camera team
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of fieldnote is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named fieldnote. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
