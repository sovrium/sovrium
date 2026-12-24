# Which Template to Start From

> Every template `sovrium init --template` scaffolds, grouped by what it replaces, with its demo and the `--from` source that brings your own data in.

Use when the person asks: "which template fits a CRM", "is there a template for forms", "something like Zapier to start from", "a template for a website with a blog".

## Operation

No operation ships for this yet: scaffold the template with `sovrium init`.

```bash
sovrium templates                                          # list them
sovrium init my-app --template baserow-alternative          # scaffold one
```

## Starter

- **hello-world**: one page that says the app runs and shows the lines that make it. One file, the default.

## Tables

Linked tables seen as grids, boards, calendars and galleries, each record in a drawer.

- **airtable-alternative**: a bakery's companies, contacts, deals, tasks, posts and inquiries, with a deals board and a public form. `--from airtable:<baseId>`.
- **baserow-alternative**: a tea wholesaler's stock in four linked tables, with a stock dashboard and a delivery form. `--from baserow:<host>#<databaseId>`.
- **google-sheets-alternative**: a team expense sheet you type into like a spreadsheet; each member reads only their own rows. `--from sheets:<spreadsheetId>`.
- **zite-alternative**: a production company's kit loans, with a loan board and an assistant that reads the records. `--from zite:<databaseId>`.

## Forms

A form that writes into a table, with the answers as a grid and a page of figures.

- **typeform-alternative**: a survey asked one question per step, with a hidden field and a score. `--from typeform:<formId>`.
- **tally-alternative**: a waitlist in three steps, with link sources, a priority score and invites in waves. `--from tally:<formId>`.
- **google-forms-alternative**: a workshop registration that shows seats left and waitlists a full date. `--from gforms:<formId>`.
- **jotform-alternative**: a patient intake with an upload, a review queue and a consent signed from an emailed link. `--from jotform:<formId>`.
- **fillout-alternative**: three hiring forms prefilled from link parameters, feeding one candidate pipeline. `--from fillout:<formId>`.
- **microsoft-forms-alternative**: staff requests, a manager approval list and a scored onboarding check. No `--from`: import `Responses.xlsx`.

## Automations

Workflows that run inside the app, with every run kept in your database.

- **zapier-alternative**: an online shop's orders through a webhook, a morning digest and a failure log. No `--from`: import `Zapfile.json`.
- **make-alternative**: a courier's support requests down a router with filters and an iterator. `--from make:<zone>/<teamId>`.
- **n8n-alternative**: a studio's leads scored in a code step and split by a switch, with a sub-workflow and an error workflow. `--from n8n:<host>`.

## Workspace, website, backend and internal tools

- **notion-alternative**: a team wiki, projects on a timeline and a board, tasks and meeting notes, readable by your AI assistant over MCP. `--from notion:<databaseId>`.
- **webflow-alternative**: a studio's public site whose blog, team and case studies are tables, with a page per post at `/blog/:slug` and an RSS feed. `--from webflow:<siteId>`.
- **supabase-alternative** (headless): a note-taking app's backend: a REST API, API keys, owner-only notes, a private bucket and a signed webhook. `--from supabase:$env.SUPABASE_DB_URL`.
- **retool-alternative**: a back office with orders, a refund approvals queue and every way to sign in. `--from retool-db:$env.RETOOL_DB_URL` for a Retool Database.

## Prove it live

`sovrium templates` prints every slug above. **Start a Template From Your Own Tool** covers `--from` and the file imports.
