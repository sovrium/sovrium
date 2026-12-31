# Guides

> Task-based guides for building with Sovrium. Each answers one question with a complete, runnable config.

Use when the person asks: "how do I put my app online", "move my data out of another tool", "where do I start", "connect my app to a database or an email service".

## Operation

No operation ships for this yet: read the guide that answers the request. Each section is one rail group of the manual:

```bash
sovrium docs guides-build     # build, migrate, templates, accessibility
sovrium docs guides-deploy    # put an app in production
```

New to Sovrium? Start with **Quick Start**.

## Deploy

- **Deploy Sovrium with Docker**: run the official container.
- **Deploy Sovrium on a VPS with systemd and Caddy**: the binary as a service, with automatic HTTPS.
- **Deploy Sovrium on Scalingo**: git-push deploy with a managed database.
- **Deploy Sovrium with Docker Compose and PostgreSQL**: app and database as one stack.

## Migrate to Sovrium

Each guide walks through `sovrium import`, which turns the tool you are leaving into Sovrium config and seed files.

- **Migrate from Airtable to Sovrium**: a base with its links, formulas and files.
- **Migrate from Notion to Sovrium**: a database with its relations and people.
- **Migrate from Supabase to Sovrium**: a project's tables, access rules, users and buckets, then your front-end.
- **Migrate from Zapier to Sovrium**: Zapier Tables and Zaps, finished and switched on one at a time.
- **Migrate from Make to Sovrium**: scenarios into automations you switch on one at a time.
- **Migrate from n8n to Sovrium**: workflows into automations you switch on one at a time.
- **Migrate from Typeform to Sovrium**: a form with its logic and its responses.

## Integrations

- **Connect Sovrium to PostgreSQL**: switch off SQLite with one variable.
- **Run Sovrium AI locally with Ollama**: private, key-free inference.
- **Store Sovrium files in S3-compatible storage**: durable object storage.
- **Send transactional email from Sovrium**: auth and automation email over SMTP.
- **Connect an AI client over MCP**: expose your app to an AI client.

## Build with Sovrium

- **Build a CRM with Sovrium**: from the template, or a minimal config you grow.
- **Templates & Examples**: scaffold a working app with `sovrium init`.
- **Collect signatures on a document**: a signing link, a code by email, an evidence file.
- **Build an accessible app**: what the engine guarantees and what stays yours.

## Operations

- **Back up and restore a Sovrium SQLite database**: a consistent one-file backup.
- **Upgrade and roll back a Sovrium app**: move versions safely, forward-only migrations.
- **Upgrade notes for earlier releases**: what changed in older releases, when you skip several versions.
- **Set up analytics and visitor consent**: what is stored, whether it waits for acceptance, and what stays yours to decide.

## Suggest a guide

Missing a deployment target, an integration or a migration? Ask for it with the **Task** form at `https://github.com/sovrium/sovrium/issues/new/choose`.

Product names such as Airtable, Notion or Zapier are trademarks of their respective owners. Sovrium is not affiliated with, endorsed by or sponsored by them; the names are used only to identify the products Sovrium can replace or import data from.
