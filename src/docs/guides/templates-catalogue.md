# Which Template to Start From

> Every template `sovrium init --template` scaffolds, grouped by what it does, with its demo and the way to bring your own data in.

Use when the person asks: "which template fits a CRM", "an app for my quotes and invoices", "plan my social media posts", "is there a template for forms", "something like Zapier to start from", "a template for a website with a blog", "write to companies to find new clients".

## Operation

No operation ships for this yet: scaffold the template with `sovrium init`.

```bash
sovrium templates                                          # list them
sovrium init my-app --template inventory                    # scaffold one
```

## Starter

- **hello-world**: one page that says the app runs and shows the lines that make it. One file, the default.

## Tables

- **crm**: a solar roofer's contacts, companies, deals and calls, in English and French, with a page for the day's work, a deals board and a public enquiry form. `--from airtable:<baseId>`.
- **prospecting**: a bicycle workshop's short message sequences to companies, in English and French, with a "Do not contact" list and the share who answered. A message leaves only when a person presses; no mailbox is read. No `--from`: import a CSV on its People page.
- **invoicing**: an office-plant supplier's quotes, invoices, payments and supplier bills, in English and French, opening on who owes what, with reminders to send and a month's papers for the accountant. No `--from`: import your own CSV files.
- **social-media**: a fern nursery's posts, written once and adjusted for each network, in English and French, with a calendar and a page for today. Connected to no network: you publish by hand, then tick the post. No `--from`: import your own CSV files.
- **inventory**: a tea wholesaler's stock in four linked tables, with a stock dashboard and a delivery form. `--from baserow:<host>#<databaseId>`.
- **expenses**: a team expense sheet you type into like a spreadsheet; each member reads only their own rows. `--from sheets:<spreadsheetId>`.
- **equipment-loans**: a production company's kit loans, with a loan board and an assistant that reads the records. `--from zite:<databaseId>`.

## Forms

A form that writes into a table, with the answers as a grid and a page of figures.

- **survey**: a survey asked one question per step, with a hidden field and a score. `--from typeform:<formId>`.
- **registrations**: a workshop registration, in English and German, that shows seats left, waitlists a full date and offers a freed seat to the next in line. `--from gforms:<formId>` or `--from tally:<formId>`.
- **client-intake**: a patient intake with an upload, a review queue and a consent signed from an emailed link. `--from jotform:<formId>`.
- **hiring**: three hiring forms prefilled from link parameters, feeding one candidate pipeline. `--from fillout:<formId>`.
- **staff-requests**: staff requests, a manager approval list and a scored onboarding check. No `--from`: import `Responses.xlsx`.

## Automations

Workflows that run inside the app, with every run kept in your database.

- **automations**: an online shop's orders through a webhook, one way out for each, a morning digest, a weekly export and a failure log. `--from make:<zone>/<teamId>` or `--from n8n:<host>`, or import `Zapfile.json`.

## Workspace, website, backend and internal tools

- **projects**: a team wiki, projects on a timeline and a board, tasks and meeting notes, readable by your AI assistant over MCP. `--from notion:<databaseId>`.
- **website**: a studio's public site whose blog, team and case studies are tables, with a page per post at `/blog/:slug` and an RSS feed. `--from webflow:<siteId>`.
- **backend** (headless): a note-taking app's backend: a REST API, API keys, owner-only notes, a private bucket and a signed webhook. `--from supabase:$env.SUPABASE_DB_URL`.
- **order-management**: a back office with orders, a refund approvals queue and every way to sign in. `--from retool-db:$env.RETOOL_DB_URL` for a Retool Database.

## Prove it live

`sovrium templates` prints every slug above. **Start a Template From Your Own Tool** covers `--from` and the file imports.
