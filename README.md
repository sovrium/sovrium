<h1 align="center">Sovrium</h1>

<p align="center">
  <strong>Describe your business to an AI. Get the app your team works in, and keep it.</strong><br />
  Sovrium is a free desktop app: you tell an AI how your work goes, and it builds and
  changes a real app beside the conversation, on your own computer. The app is a folder of
  ordinary files that belongs to you, runs anywhere, and needs no AI to run.
</p>

<p align="center">
  In beta: it runs today, and it is still changing. <a href="#what-is-not-there-yet">What is not there yet</a>.
</p>

<p align="center">
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-BSL--1.1-1b1614?labelColor=6b6765" alt="License: Business Source License 1.1" /></a>
  <a href="https://github.com/sovrium/sovrium/releases/latest"><img src="https://img.shields.io/github/v/release/sovrium/sovrium?label=release&color=1b1614&labelColor=6b6765" alt="Latest release" /></a>
  <a href="#status"><img src="https://img.shields.io/badge/status-beta-1b1614?labelColor=6b6765" alt="Status: beta" /></a>
</p>

<p align="center">
  <a href="https://sovrium.com/download">Download</a> &middot;
  <a href="#how-it-works">How it works</a> &middot;
  <a href="#for-developers-the-file-underneath">For developers</a> &middot;
  <a href="https://sovrium.com/docs">Docs</a> &middot;
  <a href="https://sovrium.com/en/changelog">Changelog</a> &middot;
  <a href="https://github.com/sovrium/sovrium/issues">Issues</a>
</p>

---

## Table of contents

- [How it works](#how-it-works)
- [Safe with any AI](#safe-with-any-ai)
- [Why the app stays yours](#why-the-app-stays-yours)
- [What is not there yet](#what-is-not-there-yet)
- [Install](#install)
- [What an app can do](#what-an-app-can-do)
- [Templates](#templates)
- [For developers: the file underneath](#for-developers-the-file-underneath)
- [CLI reference](#cli-reference)
- [Use your own AI tool](#use-your-own-ai-tool)
- [Deploy](#deploy)
- [Free and paid](#free-and-paid)
- [How this is built and tested](#how-this-is-built-and-tested)
- [Documentation](#documentation)
- [Status](#status)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

---

## How it works

The Sovrium app opens one window per app: the conversation on the left, your app on the
right, running for real on your computer.

**1. Start from where you are.** Three ways in:

- **From a tool you use today.** Sovrium lists the tools it reads and says what comes
  across from each. Your records come with you, and at the end it tells you what came
  across, what stayed behind, and why.
- **From a ready-made app**, chosen by what you need. It opens empty: bring in your own
  records, or start adding them.
- **From a description.** A blank app opens, and the conversation builds it.

**2. Choose the AI that builds with you.** The same choice holds for all your apps, and
you can change it later:

- **With your own account**: a key you already have with Anthropic, OpenAI, Mistral,
  Google, or any service that speaks the OpenAI protocol. This works best for building
  a whole app. The key is kept on your computer.
- **On this computer**: a local open model, through [Ollama](https://ollama.com), which
  the app helps you set up. It is private and safe, and best for small changes. The app
  proposes a model that suits your computer's memory and shows its licence; under 16 GB it
  proposes none, and on Windows it offers none yet.
- **Sovrium Cloud AI**: an AI with no key to bring. It is not available yet: the app
  marks it "Available soon" and links to its waiting list.

**3. Ask for what you want, in your own words.** "Add a due date to invoices." "Only
managers can see salaries." The AI shows each step in plain words and asks one question
at a time, with likely answers to pick from. Sovrium's engine does the exact work: it
checks the change, writes it, and the app on the right shows the new version.

- **Each change gets a card** with **Show me**, which opens the page where you can see
  it. If it is not what you wanted, ask for another change.
- **Nothing is lost by surprise.** A change that would delete or alter records, or show
  them to anyone, first opens a card that counts what is at stake, and nothing is written
  before you say yes.
- **History** lists every change in your business words. **Go back to before this change**
  puts the app back as it was: it asks first, and says how many later changes go too and
  what you would lose. **Context** shows the words and rules of your business the AI has
  learned.
- **Stop** works at any moment and tells you what was done.

**4. Use it every day.** The app runs on your computer with your real data. Several apps
can be open at once, one window each.

**5. Put it online, when you are ready.** In the app's settings, **Put online** opens the
Sovrium Cloud waiting list. Hosting it yourself is free: the same app runs on your own
server (see [Deploy](#deploy)).

The person using the app never sees a file, an option name or YAML. They are there for
anyone who wants them: see [For developers](#for-developers-the-file-underneath).

---

## Safe with any AI

In the Sovrium app, whichever AI you choose, nothing that would lose, open or send out your
data is written without your yes. The AI does not write your app's files. It picks from a
list of typed operations named in business terms (add a kind of thing, add a detail, say
who can see what, add a page, add an automation, add a figure or a chart, remember a rule),
and Sovrium's engine resolves the names, writes the files and checks the result.

You can also connect another AI tool to your app. When one of its changes is held for your
yes, nothing is written until you allow it in the Sovrium app.

How much an AI can build depends on the one you choose. Capable models, measured on
Mistral Medium 3.5, build an app end to end. A local open model on a 16 GB computer is
private and safe, and best for small changes; the app shows its measured score before you
choose it.

---

## Why the app stays yours

Underneath, your whole app (its tables, pages, sign-in, permissions and automations) is
described in ordinary files, in one folder on your computer: a root file and the files it
names. Every change the AI makes is a change to those files.

- **You can take it anywhere.** The same files run unchanged under the `sovrium` command,
  in Docker, or on your own server.
- **Any AI can read them**, and so can a developer, and they can be kept in version control.
- **A running app needs no AI at all.** If you stop using an AI tomorrow, your app keeps
  working.
- **It does not depend on us.** The engine is free and runs on your own machine. If the
  company behind Sovrium stopped, every app would keep running.

Your data stays where the app runs. With a local model, your business words stay on your
computer too; with your own account, what you send goes to the provider you chose.

---

## What is not there yet

Said plainly, so you know what you are getting:

- **Sovrium's own model runtime is being built.** Today, an AI on your computer runs
  through Ollama, which the app guides you to install.
- **Sovrium Cloud is a waiting list.** Putting an app online on Sovrium's machines,
  Sovrium Cloud AI, and editing a hosted app are not open yet.
- **The desktop app is tested by hand on macOS only.** On Windows and Linux, each release
  passes an automated start-up check; checks by hand are still owed.
- **A local model does not build a whole app yet.** It handles small changes; use your
  own key to build an app from the start. On Windows, no AI on your computer is offered yet.
- **The installers are not signed through Apple's or Microsoft's publisher programmes**,
  so macOS and Windows warn the first time you open one. Each ships with a detached
  `.sig` made with the Sovrium release key, and
  [Desktop troubleshooting](https://sovrium.com/en/docs/troubleshooting-desktop) shows how
  to check it first.

---

## Install

**The desktop app** is the way in for most people. Download it from the
[download page](https://sovrium.com/download) or the
[latest release](https://github.com/sovrium/sovrium/releases/latest): a `.dmg` for macOS
(Apple silicon or Intel), an installer for Windows, an AppImage or a `.deb` for Linux. The
engine is inside it. See [The Sovrium App](https://sovrium.com/en/docs/desktop-app).

**The command line**, for running Sovrium on a server or working with the file yourself.
The standalone binary needs neither Node nor Bun.

```bash
# macOS / Linux: install script (verifies the release signature and the published sha256)
curl -fsSL https://sovrium.com/install | sh

# Homebrew (macOS / Linux)
brew install sovrium/tap/sovrium

# Scoop (Windows)
scoop bucket add sovrium https://github.com/sovrium/scoop-bucket
scoop install sovrium

# Docker
docker pull ghcr.io/sovrium/sovrium:latest
```

> Already installed? The desktop app tells you when a new version is ready, and installs it
> when you press **Update and restart**. On the command line, `sovrium update` replaces a raw
> binary, or hands over to `brew upgrade` / `scoop update`.

> The `sovrium` npm package is **deprecated**: Sovrium ships as a binary, and nothing is
> published to npm.

**Requirements.** None for a trial: Sovrium defaults to embedded SQLite and local file
storage. For production, point `DATABASE_URL` at PostgreSQL 15+.

---

## What an app can do

Each row is something your app can have, whether the AI adds it or you write it yourself.
The [feature documentation](https://sovrium.com/docs) covers every option.

| Domain                   | What you get                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Tables and fields**    | More than fifty field types: text, numbers, currency, dates, selections, relationships, lookups and rollups, attachments, signatures, barcodes, formulas, autonumbers, JSON, geolocation, and AI fields. Constraints, saved views (or SQL views), per-role and per-field permissions, row scoping, outgoing webhooks, retention windows, soft delete, change history with named versions you can restore, and comments; the engine derives the indexes from how the app reads its tables.                                                                                                        |
| **Records API**          | A REST API per table with filtering, sorting, grouping, aggregation, pagination, batch writes, upsert, CSV import and export, optimistic locking, live refresh and full-text search. OpenAPI 3.1 documents generated from the same schemas.                                                                                                                                                                                                                                                                                                                                                      |
| **Authentication**       | Email and password, magic links, email codes, OAuth sign-in, two-factor (TOTP), passkeys, OpenID Connect and SAML single sign-on, SCIM provisioning, invitations, roles (`admin`, `member`, `viewer`, or your own), and customer organisations when the app declares them: one app serves several customer companies, each with its own records, owners and members, beside the tables you choose to share.                                                                                                                                                                                      |
| **Pages and components** | Server-rendered pages built from a component library on [shadcn/ui](https://ui.shadcn.com): data-bound tables, kanban boards, calendars, timelines, charts, KPIs, record detail pages, a ⌘K palette, markdown collections, conversations bound to a table (a composer with typing indicators, replies and unread markers), a notification bell and online presence. Routing with parameters, page-level access rules, interactions; on a page with a sidebar, in-app links swap the content without a full reload, and an app can be installed from its manifest with an optional offline shell. |
| **Forms**                | Public or signed-in forms with validation, conditional logic, file uploads and delivery to a table, an email or an automation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Signatures**           | Signing flows declared under a `signatures` key: send a document to its signers, verify each one by an email or text-message code, collect their marks on a page you declare, send reminders and end expired requests, then seal and timestamp the signed PDF and keep an evidence chain that `sovrium signature verify` checks offline.                                                                                                                                                                                                                                                         |
| **Design**               | One `design` key for colours, type scale, spacing, density, radius, motion and dark mode, plus per-component overrides. Exports to an agent brief, DTCG tokens, a DESIGN.md or a portable bundle with `sovrium design-system`, which can also draw the app's pages for a design tool (a Figma plugin document, a Penpot file or a Claude Design canvas), drawn from seed data, per state, or as a clickable prototype; tokens, a DESIGN.md and reworked pages import back into the config.                                                                                                       |
| **Languages and SEO**    | Multi-language apps under `/{lang}/`, translation keys, text fields that hold one value per language (served, filtered and sorted in the reader's language), per-page metadata, sitemap, robots, redirects, short links with click counts, and an `/llms.txt` for your own app.                                                                                                                                                                                                                                                                                                                  |
| **Automations**          | Triggers on record changes, comments, inbound webhooks, schedules, sign-in events, form submissions, a button, another automation, or a failed run. Actions for data, HTTP and connected services (OAuth2, API keys), email, documents and PDFs, approvals and delays, branches and loops, sub-workflows, TypeScript code steps, browser automation, and seeding or resetting the app's own data. Retries, timeouts, a runs API with replay and cancel.                                                                                                                                          |
| **AI inside the app**    | Bring a provider (Anthropic, OpenAI, Mistral, Google Gemini, local Ollama, or any OpenAI-compatible endpoint), routed local-first by default. AI fields, a chat over your data, agents bound to a role with tool allowlists, human approvals, schedules and usage limits, retrieval over your tables and documents, agent memory, speech-to-text.                                                                                                                                                                                                                                                |
| **MCP**                  | Your app as a Model Context Protocol server over HTTP (its tables and manual automations, each offered to the accounts its permissions admit, which connect their AI client with OAuth), your agents as MCP clients of external servers, and `sovrium mcp` serving your config to a local AI client over stdio.                                                                                                                                                                                                                                                                                  |
| **Files**                | Named buckets on the local disk, S3-compatible storage or PostgreSQL, with per-operation permissions, signed URLs and image transforms.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Operations**           | Embedded SQLite by default, PostgreSQL with one variable, automatic migrations on boot, backup and restore, a deployment bundle, GDPR export and erasure, built-in analytics, an activity log, operator email alerts, and opt-in ecodesign levers (`ECO_*`).                                                                                                                                                                                                                                                                                                                                     |
| **Operator console**     | `/_admin` on every app with authentication: overview with instance health, records, automation runs (which step failed, how long each took, and whose fault it was), form submissions, users, files, connections, analytics, an audit log, API keys, your design system, and a Report a problem page that prefills a bug report. Admin-only, and it operates the app's data: it never changes how the app is built.                                                                                                                                                                              |
| **Import**               | `sovrium import` brings an app in from another tool: spreadsheets and CSV files, online databases, form builders, website builders and automation platforms. `fetch` reads the tool's API, read-only, into a local snapshot; the conversion then writes tables, seed records, forms, pages and automations into your config, every automation disabled until you enable it, with a report of what did not carry over.                                                                                                                                                                            |
| **Library**              | Ready-made blocks, connections to external services and automation recipes inside the binary. `sovrium library add` copies one into your config as a file you own.                                                                                                                                                                                                                                                                                                                                                                                                                               |

---

## Templates

The ready-made apps ship inside Sovrium. In the desktop app they are the "From a
ready-made app" way to start, and open empty. On the command line, each comes with a few
sample records: `sovrium templates` lists them and
`sovrium init ./my-app --template <slug>` scaffolds one, with no download; their files are
in [`src/templates/<slug>`](src/templates).

Each template is named for the job it does and, apart from `hello-world`, comes with a demo
business on the command line. Several can bring your data in from the tool you leave: when `sovrium import fetch`
reads that tool, `sovrium init my-app --from <tool>:<source>` scaffolds the template without
its sample records and brings your data in; when you export a file from it, scaffold with
`--template`, then run `sovrium import <file>` in the project. A template name from an
earlier release still scaffolds its successor, with a notice, until the next minor release.

<details>
<summary><strong>The bundled templates</strong></summary>

<br />

| Template                                             | What you do with it                                                                             | Its demo               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------- |
| [`hello-world`](src/templates/hello-world)           | Start from one page, with nothing else yet.                                                     | —                      |
| [`crm`](src/templates/crm)                           | Follow your contacts, companies and deals, log your calls and see what to do today.             | Quillmoor Solar        |
| [`prospecting`](src/templates/prospecting)           | Write to people one by one, follow who answered, and never write again to who said no.          | Brindlecote Cycle Care |
| [`invoicing`](src/templates/invoicing)               | Write quotes, turn them into invoices, see who owes you, write reminders and keep your bills.   | Fernoise               |
| [`social-media`](src/templates/social-media)         | Note ideas, prepare each post for each network, plan the weeks and publish by hand what is due. | Marrowfern             |
| [`inventory`](src/templates/inventory)               | Know what you have in stock, and record each delivery with a form.                              | Copperleaf Tea Co.     |
| [`expenses`](src/templates/expenses)                 | Note each expense and see where each budget stands.                                             | Harbourline Studio     |
| [`equipment-loans`](src/templates/equipment-loans)   | Lend equipment and know who has what.                                                           | Fieldnote Studios      |
| [`survey`](src/templates/survey)                     | Ask one question per screen and read the results.                                               | Northlight             |
| [`registrations`](src/templates/registrations)       | Take sign-ups with seats and a waiting list.                                                    | Riverside Makers       |
| [`client-intake`](src/templates/client-intake)       | Take in requests with files, a signature and a booking.                                         | Brightwell Clinic      |
| [`hiring`](src/templates/hiring)                     | Take applications and follow each candidate to the offer.                                       | Harbor & Co            |
| [`staff-requests`](src/templates/staff-requests)     | Take your team's requests and approve them.                                                     | Meridian Desk          |
| [`automations`](src/templates/automations)           | Take in each shop order and get a summary every morning.                                        | Birch & Co             |
| [`projects`](src/templates/projects)                 | Keep projects, tasks, meeting notes and a wiki together.                                        | Larkspur Labs          |
| [`website`](src/templates/website)                   | Publish a website with a blog, a team page and a contact form.                                  | Kestrel & Finch        |
| [`backend`](src/templates/backend)                   | Keep the data your own program reads and writes, each row seen by its owner alone.              | Wrenfield              |
| [`order-management`](src/templates/order-management) | Follow each customer and order, and approve refunds.                                            | Alder & Pine Supply    |

</details>

---

## For developers: the file underneath

Everything the desktop app does goes through a configuration you can also write, read and
run yourself: a root file, `app.yaml`, and the files it names. The files, the command line,
your own AI client and version control are all still there.

**1. Write a config.** A few lines of YAML:

```yaml
# app.yaml
name: my-crm

tables:
  - id: 1
    name: contacts
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, unique: true }
      - { id: 3, name: status, type: single-select, options: [Lead, Active, Lost] }

auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword

pages:
  - name: home
    path: /
    components:
      - { type: text, element: h1, content: My CRM }
      - { type: table, dataSource: { table: contacts } }
```

**2. Run one command.**

```bash
sovrium start app.yaml
# → http://localhost:3000
# → Admin console: http://localhost:3000/_admin/login
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://sovrium.com/github/my-crm-dark.png" />
  <img src="https://sovrium.com/github/my-crm-light.png" alt="The My CRM page served from that app.yaml: the My CRM heading above a sortable, filterable grid of five contacts with their name, email and status." width="100%" />
</picture>

**3. Here is what you now have.** Every row was observed on a running instance of exactly
that file:

| You get                    | Concretely                                                                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A database table, migrated | `contacts` in embedded SQLite (or PostgreSQL with `DATABASE_URL`): `name NOT NULL`, a unique index on `email`, a `CHECK` on `status`, timestamps and a soft-delete column                                                            |
| A REST API for it          | `GET` / `POST /api/tables/contacts/records`, `GET` / `PATCH` / `DELETE …/records/{recordId}`, plus batch, upsert, CSV import, aggregate, trash and restore, history and comments                                                     |
| Validation on every write  | a missing `name` → `400`, an unknown `status` → `422`, a duplicate `email` → `409`                                                                                                                                                   |
| Sign-up and sign-in        | email and password under `/api/auth/*`, with sessions (sign-up is open because the file sets `allowSignUp`; it is closed by default); `admin`, `member` and `viewer` roles; anything a caller may not see answers `404`, never `403` |
| A server-rendered page     | `/` with the heading and a sortable, filterable grid of the contacts the visitor may read                                                                                                                                            |
| An operator console        | `/_admin`: records, automation runs, form submissions, users, files and analytics, for admins only                                                                                                                                   |
| An API description         | OpenAPI 3.1 at `/api/openapi.json` and `/api/auth/openapi.json`, and an interactive explorer at `/api/scalar`, for admins only                                                                                                       |
| The basics a site needs    | `/sitemap.xml`, `/robots.txt`, `/api/health`, hardened response headers, CSRF protection and rate limiting                                                                                                                           |

There is no code generation step: Sovrium reads the file at runtime, so the file stays
the single source of truth. Under `sovrium start --watch`, saving the file reloads the
running app.

### How the engine runs it

```text
  app.yaml / app.json / app.ts            sovrium (one binary)                     a running app
 ┌───────────────────────────┐      ┌─────────────────────────────┐      ┌──────────────────────────────┐
 │ tables, auth, pages,      │      │ 1. decode + validate        │      │ /           your pages       │
 │ forms, automations,       │ ───▶ │ 2. migrate the database     │ ───▶ │ /api/...    REST API + auth  │
 │ agents, design, buckets…  │      │ 3. serve, schedule, watch   │      │ /_admin     operator console │
 └───────────────────────────┘      └─────────────────────────────┘      └──────────────────────────────┘
       in a folder you own             SQLite or PostgreSQL, local             reloads when the file
                                      disk or S3, your AI provider            changes (--watch)
```

1. **Validate.** The config is decoded against one schema. An unknown key or a wrong
   value is refused with a message naming the path and the fix; nothing is silently
   ignored. `sovrium validate` runs this step alone, with no database.
2. **Migrate.** On boot, Sovrium compares the declared tables with the database and
   applies the difference in a transaction.
3. **Serve.** One process serves the pages, the API, authentication, file storage,
   automations and the operator console. Under `--watch`, a saved change reloads the app.

### Quick start

```bash
# 1. Scaffold an app from a template (drop the template flag for a blank starter)
sovrium init my-app --template crm
cd my-app

# 2. Check the config without starting anything
sovrium validate app.yaml
# → Valid configuration: quillmoor

# 3. Optional: load the template's sample data (accounts take this password)
SOVRIUM_SEED_PASSWORD='choose-a-password' sovrium seed app.yaml

# 4. Run it, reloading on every save
sovrium start app.yaml --watch
# → http://localhost:3000
```

- **A blank TypeScript starter**: `sovrium init my-app --typescript` writes a typed
  `app.ts` with its `tsconfig.json`. (`--typescript` cannot be combined with
  `--template`: a template ships its own config.)
- **Sign-up**: closed unless the config sets `auth.allowSignUp: true`; people otherwise join
  by invitation or are created by an administrator.
- **The first admin**: set `AUTH_ADMIN_EMAIL` and `AUTH_ADMIN_PASSWORD` before the first
  start, or run `sovrium admin create you@example.com`. The three ways are in
  [Admin & Maintenance](https://sovrium.com/en/docs/cli-admin).
- **A static site**: `sovrium build app.yaml` writes the pages to `./dist` for content
  that needs no server.

### Configuration

A config is one object, written in the format you prefer:

- **YAML or JSON**, split across as many files as you like with `$ref`.
- **TypeScript**: run `sovrium types` and the binary writes the types it accepts next to
  your config, so your editor completes and checks it. No `package.json`, no
  `node_modules`, no install:

  ```ts
  // app.ts
  import type { AppConfig } from 'sovrium'

  export default { name: 'my-app' } satisfies AppConfig
  ```

- **In your editor**: point it at the published JSON Schema,
  `https://sovrium.com/schema/app.json`, or print the one your binary accepts with
  `sovrium schema`.

The root keys are `name`, `tables`, `auth`, `pages`, `forms`, `automations`, `agents`,
`connections`, `buckets`, `design`, `languages`, `analytics`, `redirects`, `links`,
`assets`, `env` and a few more; [Schema overview](https://sovrium.com/en/docs/schema-overview)
describes each.

---

## CLI reference

`sovrium --help` prints all of this; `sovrium docs cli-api/cli` explains it in full.
A config path is optional wherever it is shown in brackets: Sovrium finds `app.yaml`,
`app.json` or `app.ts` in the current directory.

<details open>
<summary><strong>Run</strong></summary>

<br />

| Command                    | What it does                                                               | Key flags                   |
| -------------------------- | -------------------------------------------------------------------------- | --------------------------- |
| `sovrium start [config]`   | Start the server (also the default: `sovrium app.yaml`)                    | `--watch`, `-w`             |
| `sovrium dev [config]`     | Boot on fresh seed data with a dev account to sign in with, reload on save | `--no-open`                 |
| `sovrium stop`             | Stop the running server                                                    |                             |
| `sovrium restart [config]` | Restart the running server                                                 |                             |
| `sovrium reload`           | Apply the edited config to the running server                              |                             |
| `sovrium history [config]` | List, compare or restore the configs a server applied                      | `diff`, `restore`, `--json` |
| `sovrium build [config]`   | Build the pages as static files                                            |                             |

</details>

<details open>
<summary><strong>Project</strong></summary>

<br />

| Command                             | What it does                                                                                                                                                                                          | Key flags                                                                                                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sovrium init [dir]`                | Scaffold a project, blank, from a template, from your data in another tool, from a published config or from an archive written by `sovrium bundle`                                                    | `--template <name\|owner/repo>`, `--from <tool>:<source>`, `--from-url <url>`, `--from-bundle <source>`, `--typescript`, `--language <code>`, `--name` |
| `sovrium templates`                 | List the templates `init` can scaffold, read out of the binary                                                                                                                                        | `--json`                                                                                                                                               |
| `sovrium validate <config>`         | Validate a config without starting anything                                                                                                                                                           | `--json`                                                                                                                                               |
| `sovrium advise [config]`           | Review the app for risky, slow or hard-to-answer parts, each with its fix                                                                                                                             | `--database`, `--strict`, `--json`                                                                                                                     |
| `sovrium check <config>`            | Say what one role, or a visitor, may see, add, change and delete, from the config alone                                                                                                               | `--as <role\|anyone>`, `--about <name>`, `--json`                                                                                                      |
| `sovrium op <operation>`            | Change the app by one typed edit operation, the same ones the desktop app's AI uses                                                                                                                   | `--json '<arguments>'`, `--list`, `--project <dir>`                                                                                                    |
| `sovrium schema`                    | Print the JSON Schema every config is validated against                                                                                                                                               | `--output <file>`                                                                                                                                      |
| `sovrium types`                     | Write `sovrium.d.ts` and `tsconfig.json` for an `app.ts`                                                                                                                                              | `--output <dir>`                                                                                                                                       |
| `sovrium client [config]`           | Write `sovrium-client.ts`, a typed client for the app's records API, naming only what its audience may read                                                                                           | `--output <file>`, `--audience <role\|all>`, `--check`                                                                                                 |
| `sovrium seed [config]`             | Load `seed/<table>.yaml` data into the tables, here or on a hosted app                                                                                                                                | `--mode if-empty\|upsert\|replace`, `--table`, `--dir`, `--dry-run`, `--remove`, `--app`                                                               |
| `sovrium import <file\|dir>`        | Import tables, records, forms, pages and automations from another tool; `fetch` snapshots it first                                                                                                    | `--from <tool>`, `--write`, `--apply`, `--only`, `--prefix`                                                                                            |
| `sovrium migrate [config]`          | Bring the database schema forward without booting                                                                                                                                                     | `--dry-run`, `--check`, `--allow-destructive`                                                                                                          |
| `sovrium refresh [config]`          | Recompute the materialized views, or one of them                                                                                                                                                      | `--view <id>`                                                                                                                                          |
| `sovrium reindex [config]`          | Rebuild the AI knowledge index from the app's documents and tables                                                                                                                                    |                                                                                                                                                        |
| `sovrium automations <verb>`        | `test` an automation on data you choose, without a server, or release and discard `held` runs                                                                                                         | `--from-run <id>`, `--input <file>`, `--release`, `--discard`                                                                                          |
| `sovrium organizations <verb>`      | `list` the customer organisations of an app that declares `auth.organizations`, `create`, `export`, `close` or `erase` one, or `assign` it the records that belong to none                            | `--owner`, `--output`, `--yes`, `--json`                                                                                                               |
| `sovrium translations <verb>`       | `check` what the app's own copy still needs translating, or `lock` what was translated                                                                                                                | `--to <lang>`, `--json`, `--strict`                                                                                                                    |
| `sovrium library <verb>`            | `list`, `search`, `show` or `add` ready-made blocks, connections and recipes                                                                                                                          | `--kind`, `--set key=value`, `--into`, `--as`                                                                                                          |
| `sovrium add [<resource>]`          | Install one optional tool for the AI (a skill or an MCP server) into the project; none is installed by default                                                                                        | `--list`, `--json`, `--dry-run`                                                                                                                        |
| `sovrium render <asset>`            | Render a template asset (email, document) offline with sample data                                                                                                                                    |                                                                                                                                                        |
| `sovrium signature verify <export>` | Check a signing evidence export offline: every file, the event chain and the document each signer signed                                                                                              | `--json`                                                                                                                                               |
| `sovrium design-system`             | Export the design system as an agent brief, DTCG JSON, a DESIGN.md or a portable bundle, with the app's pages drawn in it; `import` maps a design tool's tokens, a DESIGN.md, or reworked pages, back | `--format md\|json\|design-md\|bundle`, `--pages`, `--seed`, `--prototype`, `--mode light\|dark`, `--output`, `--force`                                |
| `sovrium bundle [config]`           | Package the validated config, the markdown files its pages read, `public/` and `seed/` for deployment                                                                                                 | `--output`                                                                                                                                             |
| `sovrium docs [address]`            | Read the platform manual out of the binary, offline                                                                                                                                                   | `--full`, `--section`, `--list-sections`, `--format`                                                                                                   |
| `sovrium changelog [version]`       | Read the release notes this binary carries                                                                                                                                                            | `--list`, `--since <version>`                                                                                                                          |
| `sovrium skills`                    | Write this version's Agent Skills into `.claude/skills/`                                                                                                                                              | `--target claude\|agents\|all`, `--check`, `--force`                                                                                                   |
| `sovrium mcp`                       | Serve the config tools to a local AI client over stdio, for one project or for the desktop app's apps                                                                                                 | `--project <dir>`, `--apps <file>`, `--app <id>`                                                                                                       |
| `sovrium assist --apps <file>`      | The desktop app's builder for one app; the desktop app starts it                                                                                                                                      | `--app <id>`                                                                                                                                           |
| `sovrium report`                    | Print a prefilled issue address for a bug, an idea or a server error; nothing is sent                                                                                                                 | `--last-error`, `--request-id <id>`, `--feature <kind>`, `--open`                                                                                      |
| `sovrium licenses`                  | Print the third-party license notices this binary carries                                                                                                                                             | `--format`                                                                                                                                             |

</details>

<details open>
<summary><strong>Operate</strong></summary>

<br />

| Command                                | What it does                                                                                         | Key flags                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `sovrium admin create <email>`         | Create an admin account                                                                              | `--name`, `--password` (else prompted)               |
| `sovrium admin reset-password <email>` | Give an existing account a new random password, printed once, and sign it out everywhere             |                                                      |
| `sovrium secret generate`              | Print fresh secrets as `.env` lines                                                                  |                                                      |
| `sovrium secret adopt`                 | Persist `$SOVRIUM_ENCRYPTION_KEY` to the data directory                                              |                                                      |
| `sovrium secret set <NAME>`            | Keep a key the app declares, read from standard input; `list` and `remove` manage them               |                                                      |
| `sovrium backup [config]`              | Write the database, key, config and uploads to one archive                                           | `--output`                                           |
| `sovrium restore <file>`               | Put a backup back (never over a running server)                                                      | `--data-dir`, `--force`                              |
| `sovrium usage [config]`               | Print how many bytes the database and the stored files hold                                          | `--json`, `--report <file>`                          |
| `sovrium storage <verb>`               | List or forget the file deletes owed per store, or move the files to the store the server uses       |                                                      |
| `sovrium heap-snapshot`                | Write a snapshot of the running server's heap without stopping it                                    | `--force`, `--memory-limit <size>`                   |
| `sovrium update`                       | Update to the latest version, or only say whether one is out and whether it fixes a security problem | `--check`, `--json`                                  |
| `sovrium login`                        | Sign the CLI in to a Sovrium Cloud                                                                   | `--host`, `--api-key`, `--status`                    |
| `sovrium deploy [config]`              | Ship the app to your Sovrium Cloud and follow it until live                                          | `--app`, `--from-preview <id>`, `--no-wait`, `--yes` |
| `sovrium preview [config]`             | Run the app on your Sovrium Cloud at a share address of its own, without touching the live app       | `--app`, `--no-wait`, `--yes`                        |
| `sovrium env <verb>`                   | Set, list or remove the variables of a hosted app                                                    | `--app`                                              |

</details>

**Environment.** Every variable is optional; Sovrium runs with none. The ones you meet
first: `PORT` (default `3000`), `BASE_URL`, `DATABASE_URL` (PostgreSQL; omit for
SQLite), `AI_PROVIDER`, `STORAGE_PROVIDER`, `SOVRIUM_ENCRYPTION_KEY`. The full list is in
[`.env.example`](.env.example) and [Environment variables](https://sovrium.com/en/docs/env-vars).

---

## Use your own AI tool

If you already work with an AI client or a coding agent, it can read and change your app
too, on your own machine.

| What                    | How                                                                                                                                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The typed operations    | `sovrium op --list` prints the edit operations the desktop app's AI uses, with their arguments; `sovrium op <operation> --json '…'` applies one, checked like any other change.                                                        |
| Your config over MCP    | `sovrium mcp --project <dir>` lets the AI client you already use read your config, its findings, its schema and its run state over stdio, with no server and no credentials. Writing tools stay off unless you set `MCP_CONFIG_WRITE`. |
| The desktop app's apps  | `sovrium mcp --apps <file>` lets that client reach every app in the desktop app's "Your apps" list through one connection, and change one app at a time, never one you did not name.                                                   |
| The exact schema        | `sovrium schema` prints the JSON Schema of the binary you run; `sovrium types` writes its TypeScript declaration.                                                                                                                      |
| The manual, offline     | `sovrium docs <section>/<slug>` reads one article, `sovrium docs search <query>` finds one, `sovrium docs config tables[].fields[].type` looks an option up. The manual is written for an AI to read and act on.                       |
| Fast feedback           | `sovrium validate --json` returns every problem with its path and its fix.                                                                                                                                                             |
| Agent Skills            | `sovrium skills --target all` writes skills matching your Sovrium version for Claude Code and other agents, and refreshes them after an upgrade.                                                                                       |
| Your app over MCP       | With `MCP_ENABLED`, the running app serves its tables and manual automations as MCP tools, and an AI client does exactly what its signed-in account may do.                                                                            |
| Docs for LLMs           | [`sovrium.com/llms.txt`](https://sovrium.com/llms.txt) is the documentation entry point for an agent; an app can serve its own `/llms.txt`.                                                                                            |
| Your design, as a brief | `sovrium design-system app.ts` describes your design system to an agent; `--format design-md --output DESIGN.md` writes the DESIGN.md that design agents read, which `sovrium init` also writes into every new project.                |

Every edit lands in the config file, and the ordinary watcher applies it. A running app
offers no way to change its own configuration over HTTP.

---

## Deploy

The same config runs everywhere the binary or the container runs:

| Target                         | Guide                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------ |
| Docker                         | [Deploy with Docker](https://sovrium.com/en/docs/deploy-docker)                                  |
| Docker Compose with PostgreSQL | [Docker Compose and PostgreSQL](https://sovrium.com/en/docs/deploy-docker-compose-postgres)      |
| A VPS with systemd and Caddy   | [systemd and Caddy](https://sovrium.com/en/docs/deploy-vps-systemd-caddy)                        |
| Scalingo                       | [Deploy on Scalingo](https://sovrium.com/en/docs/deploy-scalingo)                                |
| Any host running a container   | point it at `ghcr.io/sovrium/sovrium` ([Installation](https://sovrium.com/en/docs/installation)) |
| Sovrium Cloud (waiting list)   | `sovrium login`, then `sovrium deploy` ([CLI reference](https://sovrium.com/en/docs/cli))        |

Before going live, read [Security hardening](https://sovrium.com/en/docs/security-hardening)
and set a public `https://` `BASE_URL`.

---

## Free and paid

The line is whose computer does the work. What runs on yours is free, and stays free:

- the engine, and the desktop app with its AI chat editor;
- an AI on your computer, or your own key with the provider you chose;
- using your apps on your computer, with their data;
- hosting your apps yourself, wherever you choose.

What runs on Sovrium's machines, or takes Sovrium's people, is paid. No feature is held
back.

- **[Sovrium Cloud](https://cloud.sovrium.com)** (waiting list, no price published
  yet): your apps online on Sovrium's machines, Sovrium Cloud AI with no key to bring, and
  editing a hosted app from a web chat.
- **[Sovrium Partner](https://partner.sovrium.com)**: we build your tools with you on
  Sovrium, and move your existing ones over.
- **[Sovrium Builder](https://builder.sovrium.com)**: a membership, open now on request,
  for people building their own company's tool on Sovrium: tutorials, skills and templates
  made in the order members vote, and a weekly live session with Sovrium's creator.

---

## How this is built and tested

**Sovrium is developed in this repository.** Next to the source you will find the user
stories, the Playwright specs traced to them, the unit tests, the CI workflows, the lint
rules, and the instructions and agents an AI coding tool works with here
([`AGENTS.md`](AGENTS.md), [`.claude/`](.claude)). [`SPEC-PROGRESS.md`](SPEC-PROGRESS.md)
is generated from the specs and holds the current figures. A small number of specs are
still tracked `test.fixme()` placeholders.

Every acceptance criterion is one `@spec` test carrying the ID of the user story it
satisfies, and each spec file also has one `@regression` test that replays those
criteria as a single continuous workflow. CI runs the regression tier and a packaging
tier against the compiled binary.

There is deliberately **no published code-coverage percentage**, because none is
measured: the gate is a test-file presence invariant, not a line threshold.

The [architecture index](docs/architecture/INDEX.md) explains how the engine is put
together, and [the quality gates](docs/architecture/quality-gates.md) what each check
holds. [SECURITY.md](SECURITY.md) states the security posture (including the absence of
any third-party penetration test) and what happens to your instance if the company stops.

---

## Documentation

The full documentation lives at [sovrium.com/docs](https://sovrium.com/docs), and the
same manual ships inside the binary (`sovrium docs`).

| Topic                         | Link                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| The Sovrium App               | [sovrium.com/en/docs/desktop-app](https://sovrium.com/en/docs/desktop-app)                           |
| Quick start                   | [sovrium.com/en/docs/quick-start](https://sovrium.com/en/docs/quick-start)                           |
| Concepts                      | [sovrium.com/en/docs/concepts](https://sovrium.com/en/docs/concepts)                                 |
| CLI reference                 | [sovrium.com/en/docs/cli](https://sovrium.com/en/docs/cli)                                           |
| Configuration and schema      | [sovrium.com/en/docs/schema-overview](https://sovrium.com/en/docs/schema-overview)                   |
| TypeScript configs            | [sovrium.com/en/docs/configuration-typescript](https://sovrium.com/en/docs/configuration-typescript) |
| Field types                   | [sovrium.com/en/docs/field-types-overview](https://sovrium.com/en/docs/field-types-overview)         |
| Automations                   | [sovrium.com/en/docs/automations-overview](https://sovrium.com/en/docs/automations-overview)         |
| AI and agents                 | [sovrium.com/en/docs/ai-overview](https://sovrium.com/en/docs/ai-overview)                           |
| Operator console              | [sovrium.com/en/docs/admin-dashboard](https://sovrium.com/en/docs/admin-dashboard)                   |
| Environment variables         | [sovrium.com/en/docs/env-vars](https://sovrium.com/en/docs/env-vars)                                 |
| Bootstrapping the first admin | [sovrium.com/en/docs/cli-admin](https://sovrium.com/en/docs/cli-admin)                               |
| Installation                  | [sovrium.com/en/docs/installation](https://sovrium.com/en/docs/installation)                         |
| Security hardening            | [sovrium.com/en/docs/security-hardening](https://sovrium.com/en/docs/security-hardening)             |
| Templates and examples        | [sovrium.com/en/docs/templates-examples](https://sovrium.com/en/docs/templates-examples)             |

Runnable example configs ship in [`src/templates/`](src/templates/); `sovrium templates` lists them.

<details>
<summary><strong>Built with</strong></summary>

<br />

[Bun](https://bun.sh) · [Hono](https://hono.dev) · [Drizzle ORM](https://orm.drizzle.team) ·
[Effect](https://effect.website) · [Better Auth](https://better-auth.com) ·
[React 19](https://react.dev) · [Base UI](https://base-ui.com) ·
[shadcn/ui](https://ui.shadcn.com) · [Tailwind CSS 4](https://tailwindcss.com) ·
[TanStack](https://tanstack.com) · [Tauri](https://tauri.app) (desktop app)

</details>

---

## Status

Sovrium is **in beta**: it runs today, and it is still changing. The API may still change
before 1.0. The engine is a **feature-complete MVP** under active production hardening:
every domain listed above is implemented, and a small number of specs, scattered across
domains, are still tracked `test.fixme()` placeholders. The desktop app's AI chat editor
is newer, and [What is not there yet](#what-is-not-there-yet) lists where it stands.

"Implemented" means the behaviour is built and locked by a spec. That is a distinct bar
from long-term production hardening, which continues as the platform matures. Release
notes are in [CHANGELOG.md](CHANGELOG.md), and `sovrium changelog --since <version>`
prints what changed since your upgrade.

---

## Contributing

**Tell us what is wrong or missing, and we build the fix.** Some reports are declined, and
no date is promised.

- **Found a bug?** Run `sovrium report` (or `sovrium report --last-error` after a failed command): it prints a prefilled [issue](https://github.com/sovrium/sovrium/issues/new/choose) address with your version and platform, and sends nothing. Add clear steps to reproduce.
- **Want a feature?** [Open an issue](https://github.com/sovrium/sovrium/issues/new/choose) describing the use case it solves.

Every issue is read and triaged.

**To change the code yourself**, fork the repository, create a branch and open a pull request
against `main`. You need no certification and no account with us. Work starts from an
issue labelled
[`status:ready`](https://github.com/sovrium/sovrium/issues?q=is%3Aopen+label%3Astatus%3Aready),
and CI runs the project's gates on your pull request. One maintainer reviews and merges
every change, and decides when a release is cut.

[CONTRIBUTING.md](CONTRIBUTING.md) has the quick start, the gates to run on your machine,
the sign-off each commit needs and the licence of what you contribute.

---

## Security

To report a vulnerability, follow [SECURITY.md](SECURITY.md), which also states the
continuity commitment. Do not open a public issue for a security report.

---

## License

Sovrium is source-available under the [Business Source License 1.1](LICENSE.md): free
to use, including to build and sell your own applications; it prevents offering Sovrium
itself as a hosting or app-building platform. Commercial licenses: license@sovrium.com.

The name and logo are covered by the [trademark policy](TRADEMARK.md).

<p align="center">
  <sub>&copy; 2025–2026 ESSENTIAL SERVICES &middot; Sovrium is a trademark of ESSENTIAL SERVICES.</sub>
</p>
