# Welcome to Sovrium

> What Sovrium is, why it exists, and how one configuration file becomes a running web application.

Sovrium is a source-available, self-hosted platform that turns a single configuration file into a running web application.

Install it with one command:

```bash
curl -fsSL https://sovrium.com/install | sh
```

**Beta.** Sovrium is in active beta. New-feature work is prioritized around the needs of Sovrium Partner clients, so the roadmap follows real projects. APIs, the configuration format and features can still change, and breaking changes may land before v1.0.

## What is Sovrium?

You describe your application (data models, sign-in, pages, design) in a YAML, JSON or TypeScript file. Sovrium runs it as a full-stack web application, with no application code and no build step.

```yaml
name: my-app

tables:
  - id: 1
    name: tasks
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true

auth:
  strategies:
    - type: emailAndPassword

design:
  colors:
    primary: '#3b82f6'
```

## Why Sovrium?

Most business applications need the same parts: data tables, sign-in, server-rendered pages and a design system. Sovrium ships all four in one binary and configures them from one file.

It runs on your own infrastructure, so your data sits in a database you control. An app can start as nothing but a name; add tables, pages, sign-in and analytics as you need them.

The source is available under the Business Source License 1.1. It is free for internal and non-commercial use, and it prevents offering Sovrium as a competing hosted service. The licence terms are in `LICENSE.md`.

## How it works

1. Define your schema in YAML, JSON or TypeScript.
2. Run `sovrium start app.yaml`.
3. Open the running app, with its data tables, sign-in and pages.

## Next steps

- **Installation**: install Sovrium locally or deploy it to a managed host.
- **Quick Start**: build and run your first app from a single config file.
- **Core Concepts**: the anatomy of a Sovrium app.

## Explore the manual

Each section covers one building block of a Sovrium app: tables and their field types, pages and the components they are composed from, forms, authentication and access control, AI fields and agents, automations, file storage, and search.

## Getting help

Report a bug or suggest an improvement as an issue at `https://github.com/sovrium/sovrium/issues`.
