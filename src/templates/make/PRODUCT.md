# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small support team that routes its incoming work automatically: the agents who answer the requests and chase the parcels, the depot dispatcher who moves them, and the admin who owns the workflows, reads their runs and brings the old ones across.

## Product Purpose

A courier's support desk: each request routed by its filters, its parcels written by a workflow it calls, every run kept.

Ferrybox: a small parcel courier answering its customers' support requests. Each request the
help form sends to a webhook is looked up against the customer's entry, then takes exactly one
route: urgent for a high priority or a Business customer, standard for a delivery or billing
question, and a fallback for whatever no filter caught, which someone sorts by hand. Its
parcels are written by a workflow it calls; the carrier's tracking feed moves them along; the
team chases one with the depot system or asks the carrier to redeliver; and the depot
dispatcher checks the ferry crossings before the vans leave. Behind a sign-in, an admin reads
the workflows and every run they made.

## Capabilities and Constraints

- **Tables** (7): requests, customers, parcels, follow-ups, failures, exports, disruptions
- **Pages** (18): overview (`/`), workflows (`/workflows`, admin), run history (`/runs`, admin),
  exports (`/exports`, admin), assistant (`/assistant`), requests (`/requests`), requests by
  route (`/requests/by-route`), follow-ups (`/follow-ups`), customers (`/customers`), failures
  (`/failures`), parcels (`/parcels`), disruptions (`/disruptions`), account
  (`/account`), sign-in, the sign-in code (`/two-step`), join, forgot your password, choose a
  password
- **Automations** (11), in three folders: `support/` route-request (webhook and by hand, a
  router with a fallback route, a commit, a called workflow), write-parcels (called), complete-request
  (a request typed in), suggest-category (AI), urgent-to-chat (schedule, signed, off until set
  up); `parcels/` watch-carrier (XML feed, new events only), chase-parcel, redeliver-parcel,
  check-disruptions (web search); `housekeeping/` export-requests (CSV, confidential),
  log-failure (failure handler)
- **Connections** (3): the Calais and Dover depot systems (API keys), the carrier (OAuth 2.0)
- **Agent** (1): support-assistant, on the Assistant page
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of ferrybox is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named ferrybox. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
