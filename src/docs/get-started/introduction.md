# Welcome to Sovrium

> What Sovrium is, why it exists, and how one configuration file becomes a running web application.

Use when the person asks: "what is Sovrium?", "can I build my business app without writing code?", "where does my data live?", "is it free to use?".

Sovrium is a source-available, self-hosted platform that turns one configuration file into a running web application. Most business applications need the same parts: data tables, sign-in, server-rendered pages and a design system. Sovrium ships all four in one binary and configures them from one file, with no application code and no build step.

## Operation

Nothing changes on this page. Each change to an app goes through a typed operation (`add_entities`, `add_field`, `set_access`, `add_page`, `add_automation`, `add_summary`, `rename_label`, `where_is`, `remember`); **Core Concepts** maps them to the config they write. To install the engine:

```bash
curl -fsSL https://sovrium.com/install | sh
```

## Config

The app (its data models, sign-in, pages and design) is described in a YAML, JSON or TypeScript file:

```yaml
name: my-app
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
auth:
  strategies:
    - type: emailAndPassword
design:
  colors:
    primary: '#3b82f6'
```

An app can start as nothing but a `name`; add tables, pages, sign-in and analytics as you need them.

## Constraints

- **Beta.** Sovrium is in active beta. New-feature work is prioritized around the needs of Sovrium Partner clients, so the roadmap follows real projects. APIs, the configuration format and features can still change, and breaking changes may land before v1.0.
- It runs on your own infrastructure, so the data sits in a database you control.
- The source is available under the Business Source License 1.1. It is free to use, including to build and sell your own applications; it prevents offering Sovrium itself as a hosting or app-building platform. The licence terms are in `LICENSE.md`.
- Each section of the manual covers one building block: tables and their field types, pages and the components they are composed from, forms, authentication and access control, AI fields and agents, automations, file storage, and search.
- Report a bug or suggest an improvement as an issue at `https://github.com/sovrium/sovrium/issues`.

## Prove it live

1. Save the config above as `app.yaml`.
2. Run `sovrium start app.yaml`.
3. Open the address it prints: the app runs, with its data table, sign-in and pages.

Next: **Installation** for other systems and managed hosts, **Quick Start** for a first app, **Core Concepts** for the anatomy of an app.
