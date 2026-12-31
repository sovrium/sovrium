# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that automates its daily routine: the members who pack the orders and read the failures, a seasonal helper who only reads them, and the admin who owns the workflows, reads their runs, decides the approvals and brings the old workflows across.

## Product Purpose

A small shop's workflows: orders from a webhook, a form, a feed and email, approvals, and every run kept.

Birch & Co: an online stationery shop wiring its shop, its warehouse and its team together.
Each sale the shop sends to a webhook becomes an order, with its buyer, its lines, its
running number, its packing label and the one way it leaves the shop, routed by its size and its channel; a wholesale sale of
1,000 euros or more waits for an admin's approval first. Orders also come from a public form,
a CSV a stockist sends, the shop's feed and reorder emails. A schedule emails the team the
last day's figures every morning; the warehouse can hear about each web-shop order once
you switch that workflow on; a shipped order asks
for a review two days later; and a run that fails is written down where the whole team reads
it.

## Capabilities and Constraints

- **Tables** (7): orders, order lines, buyers, follow-up rules, digests, failures, exports
- **Pages** (19): overview (`/`), workflows, run history and approvals (admin), orders, my
  orders, orders board, deleted orders (admin), buyers, digests, failures, exports (admin),
  assistant, account, sign-in, the sign-in code, join, forgot your password, choose a password; forms at `/forms/order` (public) and
  `/forms/wholesale` (behind a password)
- **Workflows** (23): for the orders, capture-order, complete-order, packing-label, choose-delivery,
  import-orders, poll-shop-orders, confirm-order-form, confirm-reorder-form, email-to-order,
  notify-warehouse, resend-to-warehouse, ask-warehouse, book-courier, book-follow-up-call,
  look-up-buyer, orders-to-chat, text-owner, ask-for-review; for the shop's books and logs,
  morning-digest, check-shop-page, export-orders, open-order-folders, log-failure
- **Connections** (6): warehouse, birch-shop, twilio, courier (OAuth 2.0), calendar (one per person), shop-files (SSH)
- **Agents** (2): orders-assistant, which answers the team's questions about the orders; shop-help, a chat button for the shop website's visitors
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of birch-and-co is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named birch-and-co. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
