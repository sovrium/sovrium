# Automations template — the Birch & Co demo

> **Feature Area**: Templates - Automations
> **Config**: `src/templates/automations/app.yaml` (+ `config/`, `library/`, `seed/`), generated from `scripts/build/template-sources/overlays/automations/` on the `automations` archetype
> **E2E Specs**: `specs/templates/automations/automations.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template automations` scaffolds the order follow-up of a small shop: twenty-three
workflows that run inside the app, the tables they write to, a page listing the workflows and what
each still needs, the history of every run they made, and an overview of the week. This file is its
behavioural contract: what a person who scaffolds the template, with or without its demo, must be
able to do, on which page, with which figures on the screen. Nothing here restates a pixel.

The demo is **Birch & Co**, a fictional online stationery shop wiring its shop, its warehouse and
its team together. Lou Martin (admin) owns the workflows and reads their runs; Ari Cohen (member)
packs the orders and reads the failures; Noa Levi (viewer) reads the orders. The seed holds six orders, five digests and two
failures; every date in `seed/` is relative to the day the seed runs, so `sovrium seed --today
<day>` pins them.

The twenty-three workflows, each in `config/automations/<name>.yaml`. `app.yaml` lists the eighteen
that move an order along first, then the five that keep the shop's books and logs:

| Workflow               | Trigger                                                             | What it does                                                                                                                                                                                                                                                                                                                           | Ships |
| ---------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `capture-order`        | webhook, `Authorization: Bearer <token>`                            | drops the shop's test orders, writes the order with its packing label, then runs every matching branch: an order of 200 € or more emails the owner, a market-stall order is Packed                                                                                                                                                     | on    |
| `complete-order`       | a new order with no buyer yet                                       | completes an order that came by any other road (a form, a CSV, the shop feed, an email, by hand): holds a wholesale order of 1,000 € or more, or one with no total, for an admin, then links the buyer, numbers the order, gives a wholesale one an owner and writes its packing note and label; a turned-down order goes to the trash | on    |
| `packing-label`        | called by another workflow                                          | builds an order's packing label from its reference, channel and items, and hands it back to the caller                                                                                                                                                                                                                                 | on    |
| `choose-delivery`      | a new order                                                         | sends the order one way out, the first that fits: Collected from the market stall, Courier when it is wholesale or over 20 items, Letter post otherwise; one with no item count waits To sort and the owner is emailed                                                                                                                 | on    |
| `import-orders`        | webhook, a CSV body, the same bearer token                          | turns each line of a stockist's CSV into an order                                                                                                                                                                                                                                                                                      | on    |
| `poll-shop-orders`     | schedule, every 15 minutes                                          | reads the shop's order feed over its connection and adds only the orders not seen before                                                                                                                                                                                                                                               | on    |
| `confirm-order-form`   | an answer to the order form                                         | emails the buyer a receipt once the answer is a New order                                                                                                                                                                                                                                                                              | on    |
| `confirm-reorder-form` | an answer to the wholesale reorder form                             | emails the stockist a receipt for the reorder                                                                                                                                                                                                                                                                                          | on    |
| `email-to-order`       | an email relayed by the shop's mail server                          | writes the mail as a New wholesale order, which complete-order holds for an admin since it has no total                                                                                                                                                                                                                                | on    |
| `notify-warehouse`     | a new order                                                         | sends each web-shop order to the warehouse over HTTP, tried three times                                                                                                                                                                                                                                                                | off   |
| `resend-to-warehouse`  | the Resend to warehouse button on an order                          | sends that one order to the warehouse again, for any member                                                                                                                                                                                                                                                                            | on    |
| `book-courier`         | the Book a courier collection button on an order                    | asks the courier, over its connection, to collect the order; when the courier fails, the order it had marked Packed is New again                                                                                                                                                                                                       | on    |
| `book-follow-up-call`  | the Book a follow-up call button on an order that leaves by courier | puts a 30-minute call in the calendar of the person who pressed it, tomorrow at 10:00, and stamps the order; each person connects a calendar of their own                                                                                                                                                                              | on    |
| `ask-warehouse`        | the Ask the warehouse button on an order                            | asks the warehouse where the order is and writes its answer on the order, or that it did not answer                                                                                                                                                                                                                                    | on    |
| `look-up-buyer`        | the Look up on the web button on a buyer                            | searches the web for the buyer's company through the operator's own search service, sums up the page found and keeps it on the buyer with its source                                                                                                                                                                                   | on    |
| `orders-to-chat`       | schedule, every hour of the working day                             | posts the orders to pack to the team chat, signed, tried three times                                                                                                                                                                                                                                                                   | off   |
| `text-owner`           | a new order of 200 € or more                                        | texts the owner's phone through the Twilio connection                                                                                                                                                                                                                                                                                  | on    |
| `ask-for-review`       | an order moving to Shipped                                          | waits two days, then emails the buyer to ask how it went                                                                                                                                                                                                                                                                               | on    |
| `morning-digest`       | schedule, 08:00 Europe/Paris                                        | counts and sums the orders of the last day, emails them to the team and keeps a row in Digests                                                                                                                                                                                                                                         | on    |
| `export-orders`        | schedule, Fridays at 17:00 Europe/Paris, or the button on Exports   | writes the week's orders to a CSV file kept in Exports; its runs keep no value it read                                                                                                                                                                                                                                                 | on    |
| `open-order-folders`   | schedule, 02:00 Europe/Paris                                        | opens a folder on the shop's file server, over SSH, for each wholesale order taken that has none, and stamps the order                                                                                                                                                                                                                 | on    |
| `check-shop-page`      | schedule, every hour                                                | reads the shop's home page and keeps its title and text in the run                                                                                                                                                                                                                                                                     | on    |
| `log-failure`          | a run that failed after its last retry                              | writes the workflow by its label, the error, the attempts and the run to Failures                                                                                                                                                                                                                                                      | on    |

What the template proves, and what it deliberately does not:

- It proves a business wired from configuration: a webhook guarded by
  a token the app refuses to start without, a condition that stops a run as a success, branches
  where every matching one runs, a schedule, an HTTP call with retries, and a failure handler that
  puts a failed run where the whole team reads it. Every run is kept in the app's own database.
- It proves that a team leaving Zapier, Make or n8n lands somewhere: the template scaffolds without
  its demo, says on each page where orders and failures come from, and takes a `Zapfile.json`, a
  Zapier Tables CSV, a Make blueprint, a Make team fetched from its API, an n8n export file and an
  n8n instance fetched from its API through `sovrium import`, each imported workflow switched off
  with what it still needs.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That
  a webhook authenticates, a filter stops a run or a run is recorded is proven by the platform's own
  stories; here it is proven that this template wires them where its storyline needs them.
- Some parts of an automation tool are stated as limits, not gaps: there is no
  visual editor (a workflow is a file under `config/automations/`, ADR-022), no turning a workflow
  on from the page (its state is config, read-only in the app), no replay button on the template's
  pages (a run is re-run from the operator console), and no task counting.

### Two kinds of story

- **US-TEMPLATE-AUTOMATIONS-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-AUTOMATIONS-002 to 014** go beyond the storyline, one story per area that has a
  criterion, one criterion per row. A row is one capability of its area: one the template does
  (level `a`) has a passing criterion asserting what it does; one the engine does but the template
  does not (level `b`) has a pending criterion (`test.fixme`) saying what the template must add; one
  the engine cannot do (level `c`) has no criterion and sits in the story's "Needs a capability"
  table. Each criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                         | Role   | Password                            |
| ------------------------------- | ------ | ----------------------------------- |
| `lou.martin@birchandco.example` | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `ari.cohen@birchandco.example`  | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `noa.levi@birchandco.example`   | viewer | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. A member reads and edits the orders, digests and failures; a viewer reads the
orders; only an admin deletes a record, and only an admin reads the Workflows, Run history and
Exports pages, which carry every workflow's internals, the data its runs read and the buyers'
addresses. The order webhook needs no account: it needs the token.

### Figures the seed must produce

| Figure               | Value                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| Orders, last 7 days  | 6, from five days before the seed day to the evening before it                                                 |
| Revenue, last 7 days | €711.50                                                                                                        |
| Orders by status     | New 4 (BC-1041 to BC-1044) · Packed 1 · Shipped 1 · Awaiting approval 0 (no pending approval can be seeded)    |
| Orders by channel    | Web shop 3 · Market stall 1 · Wholesale 2                                                                      |
| Digests              | 5, one per morning, the last one on the seed day                                                               |
| Failures             | 2: New sale → order Open (a channel the Orders table refuses), Resend an order to the warehouse Resolved (503) |
| Exports              | none: the first is written on a Friday, or when the admin asks                                                 |
| Workflows            | 23: twenty-one On, notify-warehouse and orders-to-chat Off                                                     |

---

## US-TEMPLATE-AUTOMATIONS-001: Automations

The storyline: the Birch & Co workflows demo, end to end. (The title is the template's name so that this
story keeps mapping to `specs/templates/automations/automations.spec.ts`.)

**As a** small team that wants to run its workflows on a server of its own,
**I want to** scaffold the template, seed it, send it a sale the way my shop would and watch it
become an order routed by its channel, run the morning digest, read every run and every workflow as
the admin while my teammate sees only the tables, and start the same app empty and bring my own Zaps,
Zapier Tables, Make scenarios and n8n workflows into it,
**so that** I can tell, without writing any configuration first, whether my workflows and the data
they write survive the move.

**Status**: `[x]` Complete

### Storyline

1. **The shop sends a sale** — a POST to `/api/automations/capture-order/webhook` with the token
   becomes an order, stamped with the moment it arrived. A large order from the market stall runs
   both branches: the owner is emailed, and the order is Packed, since it left with its buyer. A
   small web-shop order waits as New. The shop's test order stops at the condition and writes
   nothing; a sale without the token is refused.
2. **The overview** — the orders and the revenue of the last seven days, the orders to pack and the
   open failures, with the orders still to pack and the failure nobody has dealt with listed.
3. **Run history** — every run of every workflow, newest first, read in the words of the app:
   Succeeded, Stopped by a condition, Failed after retries. A row opens the run step by step in the
   operator console.
4. **The morning digest** — at 08:00, or by hand from the admin, the orders of the last day are
   counted, summed, emailed and kept as a row in Digests.
5. **One way out** — each new order leaves one way: collected, by courier or by letter post. One
   that says no item count waits To sort, and the owner is asked by email.
6. **Workflows** — the admin reads the twenty-three workflows, their trigger and their state:
   notify-warehouse and orders-to-chat are Off until their address is set and their file switched
   on. Ari, a member, does not see the Workflows, Run history and Exports pages: they answer 404.
7. **My workflows land** — the same template scaffolded without its demo refuses to start without
   its webhook token, says where orders and failures come from, and takes a Zapier export: each Zap
   arrives switched off beside the template's own workflows, with the placeholders it still needs,
   and a Zapier Tables CSV arrives as a table with its records. Make scenarios arrive the same way,
   from a blueprint file or from a team fetched from the Make API, and so do n8n workflows, from an
   export file or from an instance fetched from the n8n API, their Code nodes kept as stubs.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                                                                               | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-001        | The template validates and boots, its sign-in page names the app Birch & Co, every team page sends an anonymous visitor to sign in, and neither the records API nor the run history lists anything to them                                                                                                                                                                                              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-002        | Both seeded accounts, the admin and the member, sign in and land on the Overview, whose sidebar leads to the orders, their board, the digests and the failures; only the admin's sidebar also leads to Workflows, Run history and Exports                                                                                                                                                               | ✅     |
| APP-TEMPLATE-AUTOMATIONS-003        | The Overview shows four figures read from the orders and the failures (6 orders and €711.50 over the last 7 days, 4 to pack, 1 open failure), lists the four New orders and none already Packed, and lists the open failure but not the resolved one                                                                                                                                                    | ✅     |
| APP-TEMPLATE-AUTOMATIONS-004        | The order webhook answers 401 and writes nothing to a sale without its token or with a wrong one; with it, a large market-stall sale completes as an order already Packed with its arrival time, a small web-shop sale as an order still New, and a test sale is stopped by a condition with no order written; both runs are listed, and Run history reads them as Succeeded and Stopped by a condition | ✅     |
| APP-TEMPLATE-AUTOMATIONS-005        | The admin runs the morning digest by hand: the run completes and a new digest holds the number and the revenue of the orders received over the last day, sent to the team's address; a member asking to run it gets 404 and no digest is written                                                                                                                                                        | ✅     |
| APP-TEMPLATE-AUTOMATIONS-006        | A member gets 404 on /workflows, /runs, /exports and the APIs behind them while still reading the orders; the admin reads twenty-three workflows, every one On but notify-warehouse and orders-to-chat, which are Off until they are set up                                                                                                                                                             | ✅     |
| APP-TEMPLATE-AUTOMATIONS-007        | Scaffolded with --no-demo, the template carries no seed and validates; it refuses to start without ORDERS_WEBHOOK_TOKEN, naming it; with the token it boots, the Overview reads zero with its empty messages, Orders shows its empty message and where orders come from, the twenty-three workflows are listed, and a sale to the webhook writes the first order                                        | ✅     |
| APP-TEMPLATE-AUTOMATIONS-008        | A Zapier export imported into the empty scaffold lists, in its dry run, three workflows every one disabled, the four connection variables and five TODOs; written and applied, the three arrive disabled beside the template's own, the one with unmapped inputs names its placeholders, a Zapier Tables CSV lands as a table with its three records, and the order webhook still runs                  | ✅     |
| APP-TEMPLATE-AUTOMATIONS-106        | Each new order takes exactly one way out: Collected from the market stall, Courier when it is wholesale or over 20 items, Letter post otherwise; one that says no item count waits To sort and the owner is asked by email                                                                                                                                                                              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-107        | A Make blueprint, and a Make team fetched from its API, imported into the empty scaffold land as disabled workflows beside the template's own, and the order webhook still runs                                                                                                                                                                                                                         | ✅     |
| APP-TEMPLATE-AUTOMATIONS-119        | An n8n export file, and an n8n instance fetched from its API, imported into the empty scaffold land as disabled workflows beside the template's own, their code steps kept as stubs and one naming the channel it still needs, and the order webhook still runs                                                                                                                                         | ✅     |
| APP-TEMPLATE-AUTOMATIONS-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with workflows imported into it from Zapier, from Make and from n8n                                                                                                                                                                                                                                                   | ✅     |

### Needs a capability

None blocks the storyline: every part of it is built from shipped configuration. One limit to know:

- **What an imported workflow still needs, beyond its placeholders.** The Workflows page's To set
  column lists the `{{todo.*}}` placeholders an import writes into a step (route-new-leads names
  `associations`, `properties` and four Google Sheets inputs). The other TODOs of the import report
  leave no placeholder: a Code step kept as a commented stub (daily-digest) and a trigger that does
  not map (untitled-zap). Those two workflows read an empty To set column although they cannot run
  as they are; only the import report and the comments in the stub say so.

What the template leaves out is stated as limits, not platform gaps:

- **A visual editor and an on/off toggle.** A workflow is a file under `config/automations/`; its
  state is `enabled` in that file, read-only on the page. The product has no config editor (ADR-022).
- **Replay from the page.** A run is opened, step by step,
  in the operator console from the Run history row, and re-run there.
- **Tasks and plan limits.** A run costs nothing to count; the run history keeps every run for 90
  days by default (`SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS`).
- **Connections in the export.** No Zapier export, no Make blueprint and no n8n export carries a
  credential: the import lists the variables to set for each app, and the workflow stays off until
  they are.
- **Code nodes translated.** An imported n8n Code node is never translated: it arrives as a
  TypeScript stub with the original kept as comments.
- **Data stores in a blueprint.** A Make blueprint carries no data store: the import names each one
  the scenarios use, and its records come across as a CSV through `sovrium import ./store.csv`.

### Implementation Notes

- The spec boots `src/templates/automations/app.yaml` itself and seeds it with
  `sovrium seed src/templates/automations/app.yaml --today <the UTC day the spec runs>` into a private
  data directory. The Overview reads the last seven days from the server's clock, so the seed is
  pinned to the day of the run rather than to a fixed date, which would empty the window a week
  later. The server environment sets `ORDERS_WEBHOOK_TOKEN`, without which the app refuses to boot.
- The webhook criterion sends its sales with `fetch` and reads the order back through the records
  API, then deletes the orders it wrote, because several criteria share one booted app. The test
  sale is the shop's `"test": true` body; its run ends `skipped`, which Run history labels Stopped by
  a condition.
- The large market-stall sale runs both branches of the all-matching `path/branch`: the email to the
  owner (logged, with no SMTP configured) and the update that sets the new order to Packed. The
  status is the observable outcome; the email is not asserted.
- The digest criterion runs `morning-digest` with `POST /api/automations/morning-digest/trigger` as
  the admin, rather than waiting for its schedule. Since the last day is counted from the moment of
  the run, the spec compares the new digest with the orders whose arrival time is at or after the
  run's `since` instant, read from the same API, rather than with a fixed number. It deletes the
  digest afterwards.
- The failure path is exercised for real by APP-TEMPLATE-AUTOMATIONS-034: a sale from a channel the
  Orders table refuses fails capture-order, and log-failure writes it to Failures by the workflow's
  label. The seed's two failures, written the same way, stand for it on the Overview and the
  Failures page.
- The import criterion uses the pinned synthetic export
  `scripts/baselines/import-sources/zapier/2026-10-19/samples/zap-export.synthetic.json` and the
  pinned Tables CSV `scripts/baselines/import-sources/zapier-tables/2026-10-19/samples/table-export.synthetic.csv`.
  No spec calls Zapier, which offers no API to read Zaps from.
- The Make criterion uses the pinned real blueprint
  `scripts/baselines/import-sources/make/2026-10-19/samples/export-blueprint.real.json` and the fake
  vendor server (`specs/fixtures/import-vendor-server.ts`) for `sovrium import fetch make:eu1/123456`,
  served from the same pinned folder. No spec calls Make.
- The n8n criterion uses a sample written for this project in the shape `n8n export:workflow --all`
  gives, holding no export of a real instance:
  `scripts/baselines/import-sources/n8n/api-v1-2026-10-19/samples/export-all-workflows.synthetic.json`, and the
  same fake vendor server for `sovrium import fetch n8n:studio.example.com`. No spec calls n8n.
- An order's way out is read from its Delivery field and from the run of choose-delivery, whose
  branch step says which one path matched. The email asking the owner to sort an order is read from
  the run, since no SMTP is configured.
- Workflows and Run history are `table` components over `/api/admin/automations` and
  `/api/admin/automations/runs`, with `valueLabels` that turn the stored states into the app's words.
  Both pages declare `require: [admin]`, which answers 404 to a member.

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- Template sources: `scripts/build/template-sources/overlays/automations/` on `scripts/build/template-sources/archetypes/automations/`
- Workflows: `src/templates/automations/config/automations/`
- Toolbars: `src/templates/automations/library/block/`
- Seed: `src/templates/automations/seed/`, `seed/users.yaml` for the three accounts
- Behaviour scenarios: `docs/user-stories/template-apps/automations/behaviour/scenarios.json`
- E2E spec: `specs/templates/automations/automations.spec.ts`

---

## US-TEMPLATE-AUTOMATIONS-002: Tables the workflows write to

**As a** team whose automations fill a few tables of their own,
**I want to** keep those tables in the app, with typed fields, linked records, a formula and fields the AI fills,
**so that** what my workflows write stays structured data I can read and count, not a pile of text.

**Status**: `[x]` Complete

**Area**: `DAT` · **E2E Spec**: `specs/templates/automations/tables-the-workflows-write-to.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                        | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-AUTOMATIONS-009            | DAT-01 · the orders, digests and failures the workflows write are tables of typed fields, and a sale lands in them as numbers and dates                                                          | ✅     |
| APP-TEMPLATE-AUTOMATIONS-010            | DAT-02 · the template adds a Buyers table and links each order to its buyer by email                                                                                                             | ✅     |
| APP-TEMPLATE-AUTOMATIONS-011            | DAT-03 · the template adds an Average item price formula to orders, the total divided by the items                                                                                               | ✅     |
| APP-TEMPLATE-AUTOMATIONS-012            | DAT-04 · the template adds an AI field to failures that explains each error in plain words                                                                                                       | ✅     |
| APP-TEMPLATE-AUTOMATIONS-013            | DAT-05 · the template gives orders a Company field the AI fills from the customer email once the order exists                                                                                    | ✅     |
| APP-TEMPLATE-AUTOMATIONS-098            | DAT-02 · over the records API a viewer reads the orders, their lines and only the buyers' emails, and is answered 404 on digests, failures and follow-up rules, while a member reads every table | ✅     |
| APP-TEMPLATE-AUTOMATIONS-101            | DAT-02 · a viewer opens an order in its drawer and reads its buyer by email and its lines                                                                                                        | ✅     |
| APP-TEMPLATE-AUTOMATIONS-105            | DAT-01 · an order typed in by hand, with no received date, reads the date and time it was written                                                                                                | ✅     |
| APP-TEMPLATE-AUTOMATIONS-DAT-REGRESSION | The tables the workflows write to hold typed records                                                                                                                                             | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/tables-the-workflows-write-to.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-003: Views of the orders

**As a** member who packs the orders,
**I want to** find the orders through saved views, a search, a sort and a total under the columns,
**so that** I see what to pack next without scrolling through every order.

**Status**: `[x]` Complete

**Area**: `VEW` · **E2E Spec**: `specs/templates/automations/views-of-the-orders.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                  | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-014            | VEW-01 · the To pack view keeps the four New orders, and the search above the Orders grid keeps only the orders that match | ✅     |
| APP-TEMPLATE-AUTOMATIONS-015            | VEW-02 · the Orders grid opens newest first and keeps the Order column in place when it scrolls sideways                   | ✅     |
| APP-TEMPLATE-AUTOMATIONS-016            | VEW-03 · the Orders grid closes on a line counting the orders and adding up their total                                    | ✅     |
| APP-TEMPLATE-AUTOMATIONS-VEW-REGRESSION | The orders are found through their views, search and sort                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/views-of-the-orders.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-004: An order opened in place

**As a** member who works one order at a time,
**I want to** open an order where I am, change it, and start a workflow from it with a button,
**so that** a single order never sends me to another page or another tool.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/automations/an-order-opened-in-place.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                        | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-017            | REC-01 · a row of the Orders grid opens the order in a drawer, and a note saved there is written to it                                                                                                           | ✅     |
| APP-TEMPLATE-AUTOMATIONS-018            | REC-02 · the template adds a Resend to warehouse button to an order that starts a workflow sending it to the warehouse                                                                                           | ✅     |
| APP-TEMPLATE-AUTOMATIONS-100            | REC-02 · until the warehouse is set up, a member who presses Resend to warehouse reads on the order that nothing was sent and what an admin sets, and no failure is written                                      | ✅     |
| APP-TEMPLATE-AUTOMATIONS-123            | REC-03 · a member who books a follow-up call, asks the warehouse, books the courier or looks a buyer up before that service is set up is told nothing was done and what an admin sets, and no failure is written | ✅     |
| APP-TEMPLATE-AUTOMATIONS-REC-REGRESSION | An order opens in place and an edit there is written                                                                                                                                                             | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/an-order-opened-in-place.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-005: Forms that start a workflow

**As a** shop that takes some of its orders from people with no account,
**I want to** offer a public order form that writes an order, takes a file, opens prefilled from a link, asks only the questions that apply and guards itself from bots,
**so that** an order taken outside the web shop enters the same workflows as the others.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/automations/forms-that-start-a-workflow.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                     | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-019            | FRM-01 · the template adds a public Order form at /forms/order whose answer becomes a New order                                                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-AUTOMATIONS-020            | FRM-02 · the template lets a buyer attach a purchase order, as a file, to the order form                                                                                                                                                                                                                                                      | ✅     |
| APP-TEMPLATE-AUTOMATIONS-021            | FRM-03 · the template lets a link prefill the order form, the channel read from the address                                                                                                                                                                                                                                                   | ✅     |
| APP-TEMPLATE-AUTOMATIONS-022            | FRM-04 · the template asks for a company name on the order form only when the channel is Wholesale                                                                                                                                                                                                                                            | ✅     |
| APP-TEMPLATE-AUTOMATIONS-023            | FRM-05 · the order form takes ten answers a minute from one address, as every form does, and refuses the eleventh                                                                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-AUTOMATIONS-097            | FRM-01 · an order from the order form, a CSV or the wholesale form ends as a webhook sale does: received, linked to its buyer, numbered, labelled and, wholesale, followed up, a large or unpriced wholesale one held for an admin, marked Awaiting approval and out of To pack while it waits, New once taken, in the trash once turned down | ✅     |
| APP-TEMPLATE-AUTOMATIONS-FRM-REGRESSION | A buyer orders through the form, and the form guards itself                                                                                                                                                                                                                                                                                   | ✅     |

### Needs a capability

| Row    | Capability                                 | Gap record |
| ------ | ------------------------------------------ | ---------- |
| FRM-06 | Collecting a payment inside the order form | DEC-285    |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/forms-that-start-a-workflow.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-006: Workflows and their runs

**As a** team whose business runs on automations,
**I want to** have workflows start from a webhook, a schedule or a change, stop on a condition, branch, wait, loop, call other workflows and outside services, undo what they wrote when a service fails, and keep every run with what each step did,
**so that** the routine keeps running on its own and I can always tell what happened and why.

**Status**: `[~]` Partial

**Area**: `AUT` · **E2E Spec**: `specs/templates/automations/workflows-and-their-runs.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                      | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-AUTOMATIONS-024            | AUT-01 · capture-order runs its three steps in order, the condition, the order written and the branches, each kept in the run                                                                                                  | ✅     |
| APP-TEMPLATE-AUTOMATIONS-025            | AUT-03 · the order webhook writes each of the five values of the shop body into the order, stamped with its arrival time                                                                                                       | ✅     |
| APP-TEMPLATE-AUTOMATIONS-026            | AUT-04 · morning-digest is on, scheduled every day at 08:00                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-AUTOMATIONS-027            | AUT-05 · the shop test sale stops at the condition as a stop, not an error, and writes no order                                                                                                                                | ✅     |
| APP-TEMPLATE-AUTOMATIONS-028            | AUT-06 · the branches route by channel: a market-stall sale is Packed, a web-shop sale takes no branch and stays New                                                                                                           | ✅     |
| APP-TEMPLATE-AUTOMATIONS-029            | AUT-11 · the digest counts back one day from the moment it runs, and keeps the count and the sum of the orders since then                                                                                                      | ✅     |
| APP-TEMPLATE-AUTOMATIONS-030            | AUT-13 · notify-warehouse, once switched on in its file, sends a web-shop order to the warehouse address as JSON                                                                                                               | ✅     |
| APP-TEMPLATE-AUTOMATIONS-031            | AUT-15 · a sale of 200 euros or more runs the email to the owner, and a smaller one sends none                                                                                                                                 | ✅     |
| APP-TEMPLATE-AUTOMATIONS-032            | AUT-20 · Run history lists a run under its workflow, trigger and status, and a row opens it step by step                                                                                                                       | ✅     |
| APP-TEMPLATE-AUTOMATIONS-033            | AUT-21 · the admin re-runs a run of capture-order, and a second run of the same sale completes                                                                                                                                 | ✅     |
| APP-TEMPLATE-AUTOMATIONS-034            | AUT-22 · log-failure is on as the failure handler, and the failures it writes show the workflow, the error and the attempts                                                                                                    | ✅     |
| APP-TEMPLATE-AUTOMATIONS-035            | AUT-26 · the Workflows page shows each workflow by its label, file, trigger and state, and tells how to switch one on                                                                                                          | ✅     |
| APP-TEMPLATE-AUTOMATIONS-036            | AUT-28 · the webhook token and the warehouse address are variables the scaffold lists, and a wrong token is refused                                                                                                            | ✅     |
| APP-TEMPLATE-AUTOMATIONS-037            | AUT-02 · the template adds a workflow that checks the shop order feed every 15 minutes and writes only the orders it has not seen                                                                                              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-038            | AUT-07 · the template waits ten minutes before texting the owner about a large order, until 10:00 Paris time two days after an order is Shipped before asking for a review, and writes an imported list one order a second     | ✅     |
| APP-TEMPLATE-AUTOMATIONS-039            | AUT-08 · the template loops over the lines of a sale and writes one order line per item                                                                                                                                        | ✅     |
| APP-TEMPLATE-AUTOMATIONS-040            | AUT-09 · the template adds a packing-label workflow that capture-order calls, its answer written to the order                                                                                                                  | ✅     |
| APP-TEMPLATE-AUTOMATIONS-041            | AUT-10 · the template holds a wholesale sale of 1,000 euros or more for the admin to approve before the order is written                                                                                                       | ✅     |
| APP-TEMPLATE-AUTOMATIONS-042            | AUT-12 · the template adds a code step to capture-order that writes a packing note counting the items of the order                                                                                                             | ✅     |
| APP-TEMPLATE-AUTOMATIONS-043            | AUT-14 · the template keeps a running order number between runs and gives each new order the next one                                                                                                                          | ✅     |
| APP-TEMPLATE-AUTOMATIONS-044            | AUT-16 · the template adds a workflow that texts the owner over the Twilio connection, whose variables the scaffold lists                                                                                                      | ✅     |
| APP-TEMPLATE-AUTOMATIONS-045            | AUT-17 · the template adds a check-shop-page workflow that reads the shop home page as text, its title and its words                                                                                                           | ✅     |
| APP-TEMPLATE-AUTOMATIONS-046            | AUT-18 · the template keeps an English translation of the notes of a sale in a notes_en field the AI fills, beside the original                                                                                                | ✅     |
| APP-TEMPLATE-AUTOMATIONS-047            | AUT-19 · the template adds an import-orders webhook that turns a CSV of orders into one order per line                                                                                                                         | ✅     |
| APP-TEMPLATE-AUTOMATIONS-048            | AUT-23 · the template holds a burst of sales past a threshold for review, and its notes tell how to release them with sovrium automations held                                                                                 | ✅     |
| APP-TEMPLATE-AUTOMATIONS-049            | AUT-24 · the template tells, in the scaffold notes, how to try a changed workflow on a preview before the live one changes                                                                                                     | ⏳     |
| APP-TEMPLATE-AUTOMATIONS-050            | AUT-25 · the template tells, in the scaffold notes, how to bring back an earlier version of a workflow from the config history                                                                                                 | ⏳     |
| APP-TEMPLATE-AUTOMATIONS-051            | AUT-27 · the template lets the admin run capture-order by hand on a test sale of her own, which stops at the condition and writes no order                                                                                     | ✅     |
| APP-TEMPLATE-AUTOMATIONS-052            | the template keeps each workflow in a file of its own, named after it, and the app lists them all                                                                                                                              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-053            | AUT-30 · the template gives each wholesale order to someone of the team, Lou or Ari, to follow up                                                                                                                              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-091            | AUT-11 · the template zips the two text lists of a card-reader basket into its order lines, one SKU with its quantity each                                                                                                     | ✅     |
| APP-TEMPLATE-AUTOMATIONS-094            | AUT-14 · the morning digest reads the paper mill RSS feed and lists, in New from the mill, only the items it has not listed before                                                                                             | ✅     |
| APP-TEMPLATE-AUTOMATIONS-095            | AUT-11 · the template formats its figures for people: the packing label writes the channel in capitals and the item count with its noun, and the digest headline the order count and the sum in euros                          | ✅     |
| APP-TEMPLATE-AUTOMATIONS-108            | AUT-33 · the week's orders are written to a CSV file every Friday, or when the admin asks on the Exports page, one line per order, kept on an export that says how many it holds                                               | ✅     |
| APP-TEMPLATE-AUTOMATIONS-109            | AUT-34 · orders-to-chat, once switched on, posts the orders still to pack to the team chat, signed with an HMAC-SHA256 of its text under CHAT_SIGNING_SECRET, and posts nothing when none waits                                | ✅     |
| APP-TEMPLATE-AUTOMATIONS-110            | AUT-35 · the weekly export is confidential, its run keeping its outline and none of the buyers' addresses it read, and the shop feed is polled one run at a time                                                               | ✅     |
| APP-TEMPLATE-AUTOMATIONS-111            | AUT-36 · a member who presses Look up on the web on a buyer has the company searched through the search service of the operator, the page found summed up by the AI, and the summary kept on the buyer with its source         | ✅     |
| APP-TEMPLATE-AUTOMATIONS-114            | AUT-37 · a courier booking that fails is undone back to its commit: the order it had marked Packed is New again, the Not answered line stays, and the failure is Open                                                          | ✅     |
| APP-TEMPLATE-AUTOMATIONS-120            | AUT-38 · a search box above Run history finds the runs of one workflow by its name, and a failed run by its error                                                                                                              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-122            | AUT-39 · every night, open-order-folders opens a folder for each wholesale order taken, once, with a command it runs on the shop's file server over SSH, the server's key pinned, and does nothing until that server is set up | ✅     |
| APP-TEMPLATE-AUTOMATIONS-AUT-REGRESSION | The workflows the template ships run, branch, retry and leave a trace                                                                                                                                                          | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/workflows-and-their-runs.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-007: Pages and how they look

**As a** team that reads its workflows through a few pages,
**I want to** land on an overview, open the records from it, see the orders as a grid and a board, and have the pages carry the shop and nobody else,
**so that** the app reads as our own tool, on our own address, embedded where we need it.

**Status**: `[~]` Partial

**Area**: `APP` · **E2E Spec**: `specs/templates/automations/pages-and-how-they-look.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                               | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-054            | APP-01 · the Overview is the landing page, and an order it lists to pack opens in the drawer on the Overview itself                                                                                     | ✅     |
| APP-TEMPLATE-AUTOMATIONS-055            | APP-02 · the orders show as a grid under its toolbar and as a board with a column per status, the same six records                                                                                      | ✅     |
| APP-TEMPLATE-AUTOMATIONS-056            | APP-03 · the pages run at the compact density and follow the system light or dark preference                                                                                                            | ✅     |
| APP-TEMPLATE-AUTOMATIONS-057            | APP-07 · the sign-in page carries the Birch & Co name and icon, and names neither the vendor nor a workflow                                                                                             | ✅     |
| APP-TEMPLATE-AUTOMATIONS-058            | APP-04 · the shop website opens the order form as a pop-up over its own page, from a button and the embed script, the notes tell how to frame a page, and .env.example names SOVRIUM_FORM_EMBED_ORIGINS | ✅     |
| APP-TEMPLATE-AUTOMATIONS-059            | APP-05 · the template tells, in the scaffold notes, how to serve the app on its own domain with BASE_URL                                                                                                | ⏳     |
| APP-TEMPLATE-AUTOMATIONS-060            | APP-06 · the template hides the Built with Sovrium badge on its pages                                                                                                                                   | ✅     |
| APP-TEMPLATE-AUTOMATIONS-092            | APP-02 · the template adds a My orders page that shows each person only the orders they follow up                                                                                                       | ✅     |
| APP-TEMPLATE-AUTOMATIONS-APP-REGRESSION | The pages of the template show the records and carry the shop                                                                                                                                           | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/pages-and-how-they-look.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-008: Working on workflows together

**As a** small team sharing its automations,
**I want to** read the same records as my teammates, share one connection to each outside service and ask it from an order,
**so that** nobody keeps a private copy of the work or of the credentials.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/automations/working-on-workflows-together.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                              | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-061            | COL-01 · the admin and the member read the same orders, digests and failures, and a failure the member resolves reads resolved for the admin                                           | ✅     |
| APP-TEMPLATE-AUTOMATIONS-062            | COL-02 · the template declares the warehouse as one connection, shared by the workflows that call it                                                                                   | ✅     |
| APP-TEMPLATE-AUTOMATIONS-090            | COL-03 · the template adds Noa, a viewer who reads the orders, and lets her ask Lou, the admin, for the member role, which Lou approves                                                | ✅     |
| APP-TEMPLATE-AUTOMATIONS-099            | COL-01 · a member lists the workflows she may start, the warehouse resend among them and none of the admin's, runs it on BC-1044, and the admin reads her run under its label          | ✅     |
| APP-TEMPLATE-AUTOMATIONS-112            | COL-04 · the template declares the courier as one OAuth 2.0 connection on the shop's own client, whose variables the scaffold lists, named by the workflow that books a collection     | ✅     |
| APP-TEMPLATE-AUTOMATIONS-113            | COL-05 · the admin, and not a member, makes a link the courier opens without an account to connect the team, a page naming the app and the connection                                  | ✅     |
| APP-TEMPLATE-AUTOMATIONS-117            | COL-06 · a member who presses Ask the warehouse on an order is told where to read on, and once she reopens it the answer of the warehouse is there, dated now, in place of the old one | ✅     |
| APP-TEMPLATE-AUTOMATIONS-118            | COL-06 · when the warehouse does not answer, asking it fails into Failures under its label, and the order says it was not answered, dated now, in place of the old answer              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-121            | COL-07 · the template adds a calendar connection each member signs in to with an account of their own, from the Orders page                                                            | ✅     |
| APP-TEMPLATE-AUTOMATIONS-COL-REGRESSION | The team works the same records                                                                                                                                                        | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/working-on-workflows-together.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-009: Accounts, roles and access

**As a** admin responsible for who does what,
**I want to** give the admin and the members different rights per table, keep every page behind an account, offer a second factor at sign-in, and let each person take back a key or a forgotten password,
**so that** the workflows and the records they write are only in the hands of the people who should have them.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/automations/accounts-roles-and-access.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                           | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-063            | ACC-01 · two roles: the admin deletes an order, a member is answered 404 and the order stays                                                                                        | ✅     |
| APP-TEMPLATE-AUTOMATIONS-064            | ACC-02 · a member adds and edits orders, marks a failure resolved but rewrites nothing else of it, adds no failure and no digest, and deletes nothing                               | ✅     |
| APP-TEMPLATE-AUTOMATIONS-065            | ACC-03 · a stranger is sent to sign in from every team page, and cannot open an account of their own                                                                                | ✅     |
| APP-TEMPLATE-AUTOMATIONS-066            | ACC-04 · the template offers two-factor sign-in, which a person turns on for their account                                                                                          | ✅     |
| APP-TEMPLATE-AUTOMATIONS-093            | ACC-03 · the template puts the wholesale reorder form behind a password the shop gives its stockists, read from WHOLESALE_FORM_PASSWORD                                             | ✅     |
| APP-TEMPLATE-AUTOMATIONS-103            | ACC-04 · a member turns two-step sign-in on himself from his Account page, then signs in with a code from his app, and turns it off again                                           | ✅     |
| APP-TEMPLATE-AUTOMATIONS-115            | ACC-05 · a member finds his API keys listed on his Account page and revokes one there, and the revoked key reads nothing any more                                                   | ✅     |
| APP-TEMPLATE-AUTOMATIONS-116            | ACC-06 · someone who forgot a password opens a page, without an account open, that asks for an email to send a link to, and it and the code page both lead back to the sign-in page | ✅     |
| APP-TEMPLATE-AUTOMATIONS-ACC-REGRESSION | Each role does what the template allows it                                                                                                                                          | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/accounts-roles-and-access.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-010: Administration

**As a** admin who answers for the app,
**I want to** see who changed what, the people and their roles, how much the workflows run, and have single sign-on, provisioning, retention, log streaming and managed credentials set up,
**so that** the governance my company asked of the hosted tool holds on our own server.

**Status**: `[~]` Partial

**Area**: `ADM` · **E2E Spec**: `specs/templates/automations/administration.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                          | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-067            | ADM-03 · the activity log tells the admin who changed which order                                                                                                                                  | ✅     |
| APP-TEMPLATE-AUTOMATIONS-068            | ADM-04 · the admin finds both people and their roles in the console, which a member cannot open                                                                                                    | ✅     |
| APP-TEMPLATE-AUTOMATIONS-069            | ADM-09 · the admin reads how many workflows ran in the last day and how many records each table holds, figures a member cannot read                                                                | ✅     |
| APP-TEMPLATE-AUTOMATIONS-070            | ADM-01 · the template declares single sign-on, so the sign-in page offers to sign in with a company account                                                                                        | ✅     |
| APP-TEMPLATE-AUTOMATIONS-071            | ADM-02 · the template turns on provisioning, so an identity provider lists the people with a SCIM token                                                                                            | ✅     |
| APP-TEMPLATE-AUTOMATIONS-072            | ADM-06 · the template tells, in the scaffold notes, which outside addresses its workflows reach and how to allow a private one                                                                     | ⏳     |
| APP-TEMPLATE-AUTOMATIONS-073            | ADM-07 · the template removes a failure a year after it happened, and keeps one from today                                                                                                         | ✅     |
| APP-TEMPLATE-AUTOMATIONS-074            | ADM-08 · the template tells, in the scaffold notes, how to stream the logs with OTEL_EXPORTER_OTLP_ENDPOINT and read the runs from the API                                                         | ⏳     |
| APP-TEMPLATE-AUTOMATIONS-075            | ADM-10 · the template keeps the warehouse credential in a variable of its own, WAREHOUSE_API_KEY, listed in the scaffold                                                                           | ✅     |
| APP-TEMPLATE-AUTOMATIONS-076            | ADM-12 · the template tells, in the scaffold notes, how to choose the AI model with AI_PROVIDER and that the outbound address is the host one                                                      | ⏳     |
| APP-TEMPLATE-AUTOMATIONS-089            | ADM-05 · the template claims the company domain birchandco.example: a colleague who signs up with it is let in as a member once she chooses her password from the email, anyone else stays refused | ✅     |
| APP-TEMPLATE-AUTOMATIONS-ADM-REGRESSION | The console and the figures an admin keeps an eye on                                                                                                                                               | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/administration.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-011: Calling other apps and AI clients

**As a** team whose workflows talk to other services,
**I want to** call those services over connections that hold their credentials, declare our own integration, and let AI clients reach the app and the app reach outside AI tools,
**so that** every app we connected before can still be reached, without a catalogue in between.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/automations/calling-other-apps-and-ai-clients.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                         | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-077            | INT-16 · the template calls the warehouse over a connection that holds its key, so an order sent from its button reaches it signed                                                                                                                | ✅     |
| APP-TEMPLATE-AUTOMATIONS-078            | INT-17 · the template declares the shop as a private integration, a birch-shop connection of its own                                                                                                                                              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-079            | INT-18 · an AI client holding the API key Lou created lists the orders and the resend-to-warehouse workflow, and sends BC-1044 to the warehouse as her                                                                                            | ✅     |
| APP-TEMPLATE-AUTOMATIONS-080            | INT-19 · orders-assistant names the shop platform's MCP server, whose address and key the scaffold lists for the operator; while it is not declared the app starts, validate warns naming it, and the Workflows page lists it as Not declared yet | ✅     |
| APP-TEMPLATE-AUTOMATIONS-104            | INT-18 · a member creates an API key for his AI client himself on his Account page, shown once, and that key reads the orders                                                                                                                     | ✅     |
| APP-TEMPLATE-AUTOMATIONS-INT-REGRESSION | The template reaches other apps through connections, and AI clients reach it                                                                                                                                                                      | ✅     |

### Needs a capability

| Row    | Capability                                   | Gap record |
| ------ | -------------------------------------------- | ---------- |
| INT-21 | Starting a workflow from a browser extension | unrecorded |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/calling-other-apps-and-ai-clients.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-012: AI steps, agents and chat

**As a** team that used AI inside its automations,
**I want to** have an AI step summarise what a workflow saw, an agent that reads our records, and a chat page that answers questions about the orders,
**so that** the AI help I relied on comes with me, on a provider I choose.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/automations/ai-steps-agents-and-chat.spec.ts`

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                         | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-081           | AI-02 · the template adds an AI step to morning-digest that writes a one-line summary of the day into the digest                                                                  | ✅     |
| APP-TEMPLATE-AUTOMATIONS-082           | AI-03 · the template adds an orders-assistant agent that reads the orders to answer the team                                                                                      | ✅     |
| APP-TEMPLATE-AUTOMATIONS-083           | AI-04 · the template adds an Assistant page where the team asks questions about the orders                                                                                        | ✅     |
| APP-TEMPLATE-AUTOMATIONS-096           | AI-04 · the shop website shows the shop-help chat from its script, and a visitor with no account asks how to return a parcel and reads the answer                                 | ✅     |
| APP-TEMPLATE-AUTOMATIONS-102           | AI-03 · the orders assistant is the team's: a viewer is answered 404 by it and reads back only the public shop chat, a signed-out caller lists no agent, and a member talks to it | ✅     |
| APP-TEMPLATE-AUTOMATIONS-AI-REGRESSION | The AI steps, the agent and the chat answer about the orders                                                                                                                      | ✅     |

### Needs a capability

| Row   | Capability                                   | Gap record |
| ----- | -------------------------------------------- | ---------- |
| AI-05 | Checks on the input and output of an AI step | unrecorded |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/ai-steps-agents-and-chat.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-013: Starting from a template

**As a** person who starts a new set of workflows,
**I want to** start another app from this one, and find the other starting points,
**so that** a new workflow app never starts from a blank file.

**Status**: `[ ]` Not Started

**Area**: `BLD` · **E2E Spec**: `specs/templates/automations/starting-from-a-template.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                 | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-084            | BLD-06 · the template tells, in the scaffold notes, how to start another app from this one and where the other starting points are listed | ⏳     |
| APP-TEMPLATE-AUTOMATIONS-BLD-REGRESSION | The scaffold says where another app starts from                                                                                           | ⏳     |

### Needs a capability

| Row    | Capability                                | Gap record |
| ------ | ----------------------------------------- | ---------- |
| BLD-05 | Mapping processes and systems as diagrams | unrecorded |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/starting-from-a-template.spec.ts` (helpers in `specs/templates/automations/birch.ts`)

---

## US-TEMPLATE-AUTOMATIONS-014: Import, export and backup

**As a** team that must be able to leave and come back,
**I want to** bring orders in from a file, take them out as one, restore an order deleted by mistake and keep a snapshot of the whole app,
**so that** no record the workflows wrote is ever stuck in the app or lost by one click.

**Status**: `[~]` Partial

**Area**: `OPS` · **E2E Spec**: `specs/templates/automations/import-export-and-backup.spec.ts`

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                               | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-AUTOMATIONS-085            | OPS-01 · Import CSV above the orders adds the orders of a CSV file                                      | ✅     |
| APP-TEMPLATE-AUTOMATIONS-086            | OPS-02 · Export CSV above the orders downloads orders.csv, a header and one line per order              | ✅     |
| APP-TEMPLATE-AUTOMATIONS-087            | OPS-03 · the template adds a Trash page for orders, where a deleted order is restored                   | ✅     |
| APP-TEMPLATE-AUTOMATIONS-088            | OPS-04 · the template tells, in the scaffold notes, how to take and restore a snapshot of the whole app | ⏳     |
| APP-TEMPLATE-AUTOMATIONS-OPS-REGRESSION | The orders come in and go out as CSV                                                                    | ✅     |

### Implementation References

- Template config: `src/templates/automations/app.yaml`, `src/templates/automations/config/`
- E2E spec: `specs/templates/automations/import-export-and-backup.spec.ts` (helpers in `specs/templates/automations/birch.ts`)
