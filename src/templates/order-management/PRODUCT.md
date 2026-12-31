# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small operations team that works its customers, orders and deliveries every day: ops who file and decide the small refunds, a finance lead who decides any refund and owns the threshold, an admin who runs the team and the workflows, people who only need to read, and the customers' own contacts on their portal.

## Product Purpose

The back office of a small business: customers, orders and deliveries, refund approvals, a support assistant and a customer portal, in your own app.

Alder & Pine Supply: the operations desk of a furniture supplier that sells to studios,
offices and hotels. Its customers sit in a list, on cards or on a map; its orders are edited
in place like a spreadsheet, and each one opens with its delivery photo, the customer's
signature, its invoice and its comments; deliveries show on a calendar and a timeline; the
warehouse's own stock is read in place; refund requests are decided by the right person, each
within her own limit; trade customers follow their orders on a portal and ask for returns;
and a support assistant answers from the orders and the return policy. Every workflow behind
it is a file, and every run of it is kept.

## Capabilities and Constraints

- **Tables** (6): customers, orders (cost and margin for the team only), refunds, settings, statements, and the warehouse stock read in place from its own database
- **Pages** (24): the overview (`/`, with a 7, 30 or 90-day period), customers as a table,
  cards and a map, a customer's own page, a guided New customer, orders, an order's delivery
  signature, an order's actions page (Ask the carrier among them), deliveries, stock, refund requests, approvals, the
  assistant, the customer portal, team, settings, workflows, run history, Your account, and the
  sign-in pages
- **Forms** (3): return request (a customer contact, on her own orders), new customer, invite a customer contact
- **Automations** (18): the refund approval and its reminder, failure notice and order step; the return request receipt; order intake by webhook and the placed-date stamp; the stale orders check and monthly statements on a schedule; invoice, tracking, asking the carrier, stock check and labels from an order; welcome, invite, archive and restore
- **Roles**: admin, finance, ops, viewer, and customer for the portal
- **Singletons**: auth (sign-up closed; password, magic link, passkeys, two-step, single sign-on with role mapping, SCIM), design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of alder-and-pine is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named alder-and-pine. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
