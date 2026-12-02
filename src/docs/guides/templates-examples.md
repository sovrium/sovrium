# Templates & Examples

> Start from a working app: the starter, and one template per tool Sovrium imports from, each with a demo you can try at once and a way to bring your own data across.

Start from a working app. Each template is a runnable project named after the tool it replaces, with a demo to try at once. `sovrium templates` lists them.

```bash
sovrium init my-app --template airtable
cd my-app
SOVRIUM_SEED_PASSWORD=choose-a-password sovrium seed app.yaml   # the demo accounts and records
sovrium start app.yaml
```

## Scaffolding a project

`sovrium init` copies a template into a new or current directory. With no `--template`, it uses `hello-world`.

```bash
# Default (hello-world, agent bundle included)
sovrium init my-app

# Choose a template
sovrium init my-app --template airtable
sovrium init my-app --template typeform
sovrium init my-app --template n8n
sovrium init my-app --template webflow

# The same template, without its demo data
sovrium init my-app --template airtable --no-demo
```

`sovrium validate app.yaml` checks the config without starting. See **Project Commands** for every `init` flag.

## Starter

- **hello-world**: one page that says the app runs and shows the lines that make it. One file, the default.

## Tables

Linked tables seen as grids, boards, calendars and galleries, each record in a drawer.

- **airtable**: a bakery's companies, contacts, deals, tasks, posts and inquiries, with a deals board and a public form. `--from airtable:<baseId>`.
- **baserow**: a tea wholesaler's stock in four linked tables, with a stock dashboard and a delivery form. `--from baserow:<host>#<databaseId>`.
- **google-sheets**: a team expense sheet you type into like a spreadsheet; each member reads only their own rows. `--from sheets:<spreadsheetId>`.
- **zite**: a production company's kit loans, with a loan board and an assistant that reads the records. `--from zite:<databaseId>`.

## Forms

A form that writes into a table, with the answers as a grid and a page of figures.

- **typeform**: a survey asked one question per step, with a hidden field and a score. `--from typeform:<formId>`.
- **tally**: a waitlist in three steps, with link sources, a priority score and invites in waves. `--from tally:<formId>`.
- **google-forms**: a workshop registration that shows seats left and waitlists a full date. `--from gforms:<formId>`.
- **jotform**: a patient intake with an upload, a review queue and a consent signed from an emailed link. `--from jotform:<formId>`.
- **fillout**: three hiring forms prefilled from link parameters, feeding one candidate pipeline. `--from fillout:<formId>`.
- **microsoft-forms**: staff requests, a manager approval list and a scored onboarding check. No `--from`: import `Responses.xlsx` (see below).

## Automations

Workflows that run inside the app, with every run kept in your database.

- **zapier**: an online shop's orders through a webhook, a morning digest and a failure log. No `--from`: import `Zapfile.json` (see below).
- **make**: a courier's support requests down a router with filters and an iterator. `--from make:<zone>/<teamId>`.
- **n8n**: a studio's leads scored in a code step and split by a switch, with a sub-workflow and an error workflow. `--from n8n:<host>`.

## Workspace, website, backend and internal tools

- **notion**: a team wiki, projects on a timeline and a board, tasks and meeting notes, readable by your AI assistant over MCP. `--from notion:<databaseId>`.
- **webflow**: a studio's public site whose blog, team and case studies are tables, with a page per post at `/blog/:slug` and an RSS feed. `--from webflow:<siteId>`.
- **supabase** (headless): a note-taking app's backend: a REST API, API keys, owner-only notes, a private bucket and a signed webhook. `--from supabase:$env.SUPABASE_DB_URL`.
- **retool**: a back office with orders, a refund approvals queue and every way to sign in. `--from retool-db:$env.RETOOL_DB_URL` for a Retool Database.

## Coming from a tool

`--from <tool>:<source>` picks the template for that tool, scaffolds it without its demo, then fetches and imports your data read-only. It reads the token from the same variable as `sovrium import fetch`:

```bash
sovrium init my-app --from airtable:<baseId>
```

For a tool you export as a file, scaffold with `--no-demo`, then import inside the project:

```bash
sovrium init my-app --template microsoft-forms --no-demo
sovrium import ./Responses.xlsx --from microsoft-forms --config app.yaml --write --apply
```

Zapier works the same way, with `--template zapier` and `sovrium import ./Zapfile.json --config app.yaml --write --apply`. Each template's README has a "Coming from <Tool>" section. **Migrating From Another Tool** covers every source and its token.

:::details When `--from` refuses

- **A table of yours shares a name with the template's.** `--from` refuses. Follow the template's README, which uses `--prefix` instead.
- **Retool workflows and classic apps** come in from their export files, not `--from`.

:::

:::details Retired template names

Each old name still scaffolds the template that took it over, with a notice, until the next minor release. `sovrium templates --json` lists them under `replaces`.

| Old name                                                            | Now               |
| ------------------------------------------------------------------- | ----------------- |
| `crm`, `content-calendar`                                           | **airtable**      |
| `inventory`                                                         | **baserow**       |
| `expenses`                                                          | **google-sheets** |
| `assets`                                                            | **zite**          |
| `events`                                                            | **google-forms**  |
| `helpdesk`, `people`                                                | **jotform**       |
| `automation-recipes`                                                | **zapier**        |
| `docs-site`, `knowledge-base`, `intranet`, `mcp-server`, `projects` | **notion**        |
| `landing-page`, `marketing-site`, `blog`                            | **webflow**       |
| `api-only`                                                          | **supabase**      |
| `app-starter`, `company-os`                                         | **retool**        |

:::

## Anatomy of a template

Every template is a directory with an `app.yaml` entry point. Beyond the starter, it splits its config under `config/`, one file per table or page:

```text
airtable/
├── app.yaml                 # Entry point; references everything via $ref
├── config/
│   ├── auth.yaml            # Singleton: auth strategies, roles
│   ├── design.yaml          # Singleton: the design system
│   ├── tables/
│   │   ├── companies.yaml   # One file per table
│   │   └── contacts.yaml
│   └── pages/
│       ├── home.yaml        # One file per page
│       └── companies.yaml
├── seed/                    # The demo records, loaded by sovrium seed
└── public/                  # Static assets (favicon, images)
```

`app.yaml` pulls each part in with `$ref`:

```yaml
name: fernhill

auth:
  $ref: ./config/auth.yaml

design:
  $ref: ./config/design.yaml

tables:
  - $ref: ./config/tables/companies.yaml
  - $ref: ./config/tables/contacts.yaml

pages:
  - $ref: ./config/pages/home.yaml
  - $ref: ./config/pages/companies.yaml
```

An object whose only key is `$ref` is replaced by that file's contents before validation, at any depth. Keep a small config in one file; split once you have several tables or pages. **Multi-file Configs** covers the details.

## Agent skills in every scaffold

Every scaffold gets a `CLAUDE.md` for that app and Sovrium's agent skills under `.claude/skills/`, matching the version you run. Run `sovrium skills` after an upgrade to refresh them. The skills teach an assistant to read `sovrium docs`, then validate, run and check its work in a browser. **Agent Skills** covers them.

## Learning path

1. **hello-world**: the minimal shape of a config and the `pages` array.
2. **airtable**: tables, links, auth, and the same records as a grid, a board and a calendar.
3. **typeform** or **google-forms**: a form that writes into a table, asked in steps.
4. **zapier** or **n8n**: automations, their triggers and steps, and the run history.
5. **webflow**: a public site whose content lives in tables, with a page per record.
6. **supabase**: Sovrium headless, as a REST backend with row rules and API keys.
7. **retool**: approvals, settings and every way to sign in, in one back office.

## Related reading

- **Quick Start**: zero to running app, in YAML or in TypeScript.
- **Configuration Files**: YAML, JSON, TypeScript, and `$ref` multi-file composition.
- **CLI Overview**: `sovrium init` and the full command surface.
- **Migrating From Another Tool**: every source `sovrium import` reads, and its token.
- **MCP Overview**: how an app's tables reach your AI assistant, as the `notion` template's do.
