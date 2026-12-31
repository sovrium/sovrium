# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small operations team that tracks stock in linked tables: the clerks who record deliveries and dispatches, and the operations lead who also owns the suppliers, the reorder levels and the import of the old data.

## Product Purpose

Stock in linked tables you host yourself: saved views, a board, a calendar, a delivery form.

Copperleaf Tea Co.: the stock of a small loose-leaf tea wholesaler, as four linked tables
on your own server. Products, suppliers, warehouses and a ledger of stock movements, each
with a grid whose saved views answer one question apiece; a record opens wide in place,
label above value; the products also have a board and a gallery, the movements a calendar;
a dashboard shows what to reorder; short forms record a delivery and a shelf count; and
automations stamp, route, log and send each movement as it is written.

## Capabilities and Constraints

- **Tables** (8): suppliers, warehouses, products, movements, stock counts, reorder lists,
  corrections, count uploads
- **Pages** (18): dashboard (`/`), a grid per table, products by category and as a gallery,
  the movement calendar, the deliveries timeline, deleted movements, the delivery form and the
  stock count inside the app, the count-sheet upload, sign-in, and the public catalogue
  (`/catalogue`), read with no account
- **Forms** (3): record-delivery (`/forms/record-delivery`), stock-count
  (`/forms/stock-count`, one question per step) and count-upload, all signed-in, writing into
  the movements and the count uploads
- **Automations** (15): stamps on each new movement and edited supplier, a batch code from a
  code step, a router naming who checks a dispatch, a carrier notice to
  `COPPERLEAF_CARRIER_URL` and every movement sent to `COPPERLEAF_WEBHOOK_URL`, a log of
  deleted movements, a scanner webhook (with `STOCK_SCANNER_TOKEN`), a recount button, a
  reorder list run by hand and emailed to `STOCK_INBOX`, a previous lead time kept, a
  reorder email drafted by AI (idle until `AI_PROVIDER` is set), mention notices, the
  count-sheet reader, and nightly-reset (idle unless `SOVRIUM_SELF_SEED=reset`)
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of copperleaf is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named copperleaf. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
