# Sovrium Example Configurations

Each example is a **directory** containing an `app.yaml` entry point plus a `config/` subtree split per the conventions documented in the scaffolded `CLAUDE.md` (one file per collection entity, one file per singleton, scalars stay inline). Use these as starting points or references when building your own app.

The catalog holds one starter and one template per tool `sovrium import` reads. Each tool template is named after that tool, opens on a demo you can try at once, and brings your own data across: `sovrium init my-app --from <tool>:<source>` scaffolds it without the demo and imports what you already have. Its README, generated from `template.yaml`, has a "Coming from <Tool>" section with the steps.

`sovrium init` writes a `CLAUDE.md` describing that app's structure and an `.env.example` listing the variables it reads; the template's GitHub mirror carries a generated README and licence. Run `sovrium skills` in a scaffolded project to write the Agent Skills for your Sovrium version into `.claude/skills/`, so an AI assistant is productive in it immediately.

Those generated files are written from the template's `template.yaml`, the one file of hand-written prose beside its config: a title, a tagline, an introduction, an `audience` (one or two sentences saying who the app is for and who uses it, by role), what the app holds, the variables it reads, and an optional `demo` (whether `seed/` is demo data, a glance line, the demo-only paths that `init --no-demo` leaves out). It stays in this repository; a new project never receives it.

## Starter

| Template        | Description                                                                                                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **hello-world** | The first page after `sovrium init`: it says the app runs, shows the **`app.yaml` lines** that make it, links the docs and the templates, follows the system scheme, and answers a missing route with a 404. One file. |

## Tool alternatives

The tool templates are grouped by the kind of app they are. Within a group they share a base, and each one carries its own demo.

### Tables

Linked tables seen as grids, boards, calendars and galleries, each record in a drawer. They share one base, so the same moves work in all four.

| Template                      | Description                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **airtable-alternative**      | Fernhill & Co: six **linked tables**, each with a grid of saved views, totals and a record drawer; the deals and posts as a **board**, a **calendar** and a **gallery**; an overview page of figures; a **public form** that writes into a table; closed sign-up.                                                                                                              |
| **baserow-alternative**       | Copperleaf Tea Co: a tea wholesaler's stock as four **linked tables** on your own server; grids whose **saved views** each answer one question, a record that opens wide, label above value; a **board**, a **gallery** and a **calendar**; a stock dashboard; a signed-in **delivery form**.                                                                                  |
| **google-sheets-alternative** | Harbourline Studio: one wide **expense sheet typed into like a spreadsheet** (cell editing, fill handle, a blank row that adds a record), its **saved views as tabs**, **formula** and **dropdown** columns, a **budget sheet** that adds up the spend, a **summary page** of figures and a chart, and **rows each member alone can read**.                                    |
| **zite-alternative**          | Fieldnote Studios: a production company's camera and sound kit as four **linked tables**, with an **assistant** that reads the records and requests or edits loans; a **loan board** where moving a card approves a request or marks a return while **automations stamp the times**; a **catalogue** of the kit; **My loans** for each borrower; a signed-in **request form**. |

### Forms

A public or signed-in form that writes into a table, with the answers as a grid and figures. Each one runs a different form: steps, rules, hidden fields, scores, uploads, signatures, approvals.

| Template                        | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **typeform-alternative**        | Northlight: a **public survey** asked one question per step, with a rule that asks for an email only of interview volunteers, a **hidden field** filled from the link and a **score** worked out from the answers; a summary of figures and charts; the responses as a grid with a drawer; a **panel** of volunteers filled by an automation, with an interview calendar; closed sign-up.                                                                                             |
| **tally-alternative**           | Lumen Labs: a **public waitlist** in three steps, with a rule that asks large teams one more question, **hidden fields** for the link's source and referrer, and a **priority score** worked out from the answers; results as figures and charts; the signups as a grid with a To invite view and a drawer; **invites** in waves, on a board by status; closed sign-up.                                                                                                               |
| **google-forms-alternative**    | Riverside Makers: a **public registration form in steps** that skips a step depending on an answer, asks a **grid question** one row at a time and offers the workshop dates with their **seats left**; a full date puts the registration on a **waitlist** through an automation; the registrations as a **sheet** typed into for the check-in, a summary of figures and charts, the workshops with a calendar; closed sign-up.                                                      |
| **jotform-alternative**         | Brightwell Clinic: a **public patient intake** in four steps with an **insurance-card upload**, a pain scale shown only for the visits that need it and a **skip** over the health questions for returning patients; a **review queue** where the team assigns, approves or declines each intake; the patient **signs the consent** from an emailed link; appointments on a week calendar.                                                                                            |
| **fillout-alternative**         | Harbor & Co: **three public forms** in steps (an application, a reference and an answer to an offer), filled in part from **link parameters** (`?role=`, `?source=`, `?candidate=`), with rules that ask a question only when an earlier answer calls for it and a **fit score**; a **candidate pipeline** linking the three, with a **saved view per hiring stage** and a board; automations that add each candidate, email the referee and record the offer answer; closed sign-up. |
| **microsoft-forms-alternative** | Meridian Desk: an **internal requests desk** for signed-in staff, with **time-off and equipment forms** whose next question follows the answer, a **manager approval list** with Approve and Decline on each row, each person's own requests, responses grids laid out like a **responses workbook**, and an **onboarding check scored** from its right answers; closed sign-up.                                                                                                      |

### Automations

Workflows that run inside the app, with every run kept in your own database and a page that shows each workflow's trigger and steps.

| Template               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **zapier-alternative** | Birch & Co: an online shop wired by four **workflows** read as a trigger and its steps: a **webhook** behind a bearer token writes each sale as an order and routes it through **branches**, a **schedule** emails a morning digest and keeps its figures, a workflow to the warehouse ships **switched off** until set up, and a **failure handler** logs failed runs; a **Workflows** page with each one's trigger and state, a **run history** kept in your own database, the orders as a grid and a board; closed sign-up.                                                                                                                                                                                                                                         |
| **make-alternative**   | Ferrybox: a courier's support desk wired by three **workflows**: a **webhook** behind a bearer token reads the customer from a **keyed table**, sends each request down exactly one route of a **router** whose routes each carry a **filter**, with a **fallback route** for what no filter caught, walks the request's parcels with an **iterator** and counts them, then writes the customer back; a schedule to the team chat ships **switched off**, a **failure handler** logs failed runs; **Workflows**, a **run history** kept in your own database, the requests as a grid and a **board by route**; closed sign-up.                                                                                                                                         |
| **n8n-alternative**    | Bramblewood: a design studio's lead desk wired by four **workflows**: a **webhook** behind a bearer token scores each lead in a **code step** written in TypeScript, hands it to a team with a three-way **switch**, then qualifies or nurtures it with a two-way **condition**; a qualified lead gets one scoping task per service from a **loop** and starts a **sub-workflow** that **waits** fifteen minutes before it chases an unclaimed lead; an **error workflow** logs every failed run, and a second one, posting to the chat through an installed **connection**, ships **switched off** with its code step still a **stub**; **Workflows**, a **run history** kept in your own database, leads as a grid and a **board by status**, tasks; closed sign-up. |

### Workspace

A team wiki, projects and tasks, readable by your assistant over MCP.

| Template               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **notion-alternative** | Larkspur Labs: a team workspace with a **wiki of nested pages** in the sidebar (callouts, toggles, columns, an outline), **projects** as a table, a **timeline**, a board and a gallery, each opening in a **drawer** with its brief and its tasks, **tasks** on a board, a calendar and a **My tasks** page, **meeting notes** on a calendar, **search** with Control or Command and K, and the tables readable by your **AI assistant over MCP**; closed sign-up. |

### Website

A public website whose content lives in tables.

| Template                | Description                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **webflow-alternative** | Kestrel & Finch: a design studio's **public website** whose **blog, team and case studies are tables**, with **one page per post and per case study** read by its slug, drafts kept off the site by a **row-level rule**, scheduled posts, an RSS feed, a **contact form** that emails the studio, and behind a sign-in a grid and a drawer per table; roles admin and editor. |

### Backend

No pages for people: an API, keys and row rules for an app you build elsewhere.

| Template                 | Description                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **supabase-alternative** | Wrenfield: the **backend** of a note-taking app, headless: profiles, notes and teams behind a **REST API**, accounts **anyone can open** with **API keys**, **owner-only rows** (another person's note answers 404) and team-shared notes, a **private bucket** for attachments, a **signed webhook** that writes a row, a typed client from `sovrium client`, and one landing page with the calls to paste. |

### Internal tools

A back office with approvals, settings and every way to sign in.

| Template               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **retool-alternative** | Alder & Pine Supply: a small business's **back office** with **customers** in a list and the chosen one **beside it** (spend by month, latest orders), **orders** whose drawer files a **refund request**, an **approvals queue** where ops decide up to a **threshold** kept in **settings** and an admin above it, an **overview over 7, 30 or 90 days**, the approval **workflow** with its **run history**, **every way to sign in** (password, magic link, passkey, single sign-on, two-step), and a **viewer** role that never sees the margins. |

The seeded demo accounts are for trying a template, not for running it: every one of them, the admin included, shares the password in `SOVRIUM_SEED_PASSWORD`, and their addresses are in the README on the template's GitHub mirror. That README says what to change before other people can reach the app.

## Deliberately out of scope

Some Odoo-style modules are intentionally **not** in this catalog:

- **Accounting** (double-entry ledgers, taxes, bank reconciliation): accounting-grade correctness is jurisdiction-specific and audit-critical; pair Sovrium with dedicated accounting software. The `google-sheets` template covers the expense and budget trail most teams actually need.
- **Manufacturing / MRP, point-of-sale, VoIP, IoT**: hardware- and real-time-heavy domains outside what a config interpreter should promise.
- **eCommerce with payments, bulk email/SMS campaigns**: payment rails and deliverability infrastructure are external services; the `airtable-alternative` template plans posts and campaigns without pretending to send them.

## Quick Start

### Create a new project

```bash
# Default (no --template: a minimal app.yaml + CLAUDE.md + starter agent)
sovrium init my-app

# Starter
sovrium init my-app --template hello-world

# Tool alternatives, with their demo
sovrium init my-app --template airtable-alternative
sovrium init my-app --template baserow-alternative
sovrium init my-app --template google-sheets-alternative
sovrium init my-app --template zite-alternative
sovrium init my-app --template typeform-alternative
sovrium init my-app --template tally-alternative
sovrium init my-app --template google-forms-alternative
sovrium init my-app --template jotform-alternative
sovrium init my-app --template fillout-alternative
sovrium init my-app --template microsoft-forms-alternative
sovrium init my-app --template zapier-alternative
sovrium init my-app --template make-alternative
sovrium init my-app --template n8n-alternative
sovrium init my-app --template notion-alternative
sovrium init my-app --template webflow-alternative
sovrium init my-app --template supabase-alternative
sovrium init my-app --template retool-alternative

# Coming from a tool: the template without its demo, plus your data
AIRTABLE_TOKEN=pat… sovrium init my-app --from airtable:appX9kQ2vLmN7
```

### Run your app

```bash
# Start the development server
sovrium start app.yaml

# Validate your config without starting
sovrium validate app.yaml

# Print the JSON Schema for reference
sovrium schema
```

> A template that declares an AI agent (`zite`) needs an AI provider at runtime:
> set `AI_PROVIDER` (e.g. `ollama` with `AI_BASE_URL`) before `sovrium start`.
> `sovrium validate` works without one.

### Modify and iterate

Edit your YAML file and restart the server. Sovrium validates your config against the AppSchema on every start, so you get immediate feedback on errors.

## Schema Reference

Run `sovrium schema` to print the full JSON Schema, or see `src/domain/models/app/index.ts` for the Effect Schema source.

### Key sections

- **name** (required) -- App name (npm naming conventions)
- **version** -- SemVer version string
- **description** -- Single-line description
- **auth** -- Authentication strategies, roles, 2FA
- **tables** -- Data models with typed fields and relationships
- **theme** -- Colors, fonts, spacing, shadows, border radius
- **languages** -- i18n with translations and browser detection
- **components** -- Reusable UI component templates
- **pages** -- Server-rendered pages with sections and metadata
- **forms** -- Standalone (optionally public) forms that write to tables
- **automations** -- Triggers (record, cron, webhook, form, failure) + actions
- **buckets** -- Named storage buckets with per-bucket permissions
- **agents** -- AI agents with RBAC roles and double-gated table access

### Field types

Tables support these field types: `single-line-text`, `long-text`, `rich-text`, `email`, `phone-number`, `url`, `integer`, `decimal`, `currency`, `percentage`, `checkbox`, `single-select`, `multi-select`, `date`, `duration`, `single-attachment`, `multiple-attachments`, `relationship`, `lookup`, `rollup`, `formula`, `user`, `created-by`, `updated-by`, `created-at`, `updated-at`, `autonumber`, `barcode`, `color`, `geolocation`, `json`, `rating`, `progress`, `status`, `button`, `count`, `array`.

## Product names

Product names such as Airtable, Notion or Zapier are trademarks of their respective owners. Sovrium is not affiliated with, endorsed by or sponsored by them; the names are used only to identify the products Sovrium can replace or import data from.
