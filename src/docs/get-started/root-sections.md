# The Root Sections

> Every top-level key of a Sovrium config, what it declares, and the article that documents it.

Use when the person asks: "where do I put my pages in the config?", "which part of the file holds the colours?", "what can my app have besides tables?", "where are the translations declared?".

Only `name` is required. Each other root section is added when the app needs it, and each one has its own article.

## Operation

No single operation covers a root section: `add_entities` writes `tables`, `add_page` writes `pages`, `add_automation` writes `automations`, `remember` writes `glossary`. For any other section, no operation ships for this yet: edit the config below.

## Config

```yaml
name: crm
displayName: Riverside CRM
tables:
  - name: contacts
    fields:
      - { id: 1, name: name, type: single-line-text }
design:
  colors:
    primary: '#0f766e'
badge: false
```

## Data, logic and access

- `name`, `displayName`, `version`, `description`: the app's identity. **App Metadata**
- `tables`: data models and their fields. **Tables Overview**
- `forms`: forms that take submissions in. **Forms Overview**
- `auth`: sign-in, roles and permissions. **Authentication Overview**
- `automations`, `actions`: triggers and the steps they run. **Automations Overview**, **Reusable Actions**
- `connections`: credentials for outside services. **Automations Overview**
- `agents`: AI agents acting under a role. **AI Overview**
- `buckets`: file storage. **Buckets Overview**
- `env`: variables automations read as `$env.NAME`. **Environment Variables**
- `glossary`: the business's words and rules. **Business Glossary**

## Pages, design and publishing

- `pages`: server-rendered pages built from components. **Pages Overview**
- `components`: reusable page pieces, placed with `$ref`. **Reusable Components**
- `design`: colours, type, spacing and voice. **Design System**
- `languages`: translations with `$t:` keys. **Languages**
- `palette`: the command palette and what it searches. **Command Palette**
- `systemSources`: platform data a page reads without a table. **System Sources**
- `analytics`: first-party analytics without cookies. **Set up analytics and visitor consent**
- `redirects`, `links`: URL redirects and short links under `/l/`. **URL Redirects**, **Short Links**
- `llms`: the `llms.txt` the app publishes. **Publish llms.txt**
- `decisions`: decision records the app publishes. **Decision Records**
- `admin`: the operator console at `/_admin`. **Admin Dashboard**
- `badge`: the "Built with Sovrium" badge, removed with `badge: false`. **Built with Sovrium Badge**

## Constraints

- An unknown root key is refused by `sovrium validate` as `Unknown property` with an `Accepted here` list of every root key, including ones not listed above (`consent`, `assets`, `sharedFolders`, `notifications`, `signatures`, `install`, `postgres`, `readModels`).
- Records are not a root section: they are the rows of the tables, read and written at runtime. See **Records Overview**.

## Prove it live

`sovrium validate app.yaml` accepts the config above; `sovrium start app.yaml` serves it without the badge.
