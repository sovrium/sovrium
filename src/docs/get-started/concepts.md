# Core Concepts

> The anatomy of a Sovrium app: the configuration object, its root sections, and the philosophy that turns one file into a full-stack application.

Use when the person asks: "how does my app actually work?", "what is in the config file?", "if I add clients, where does that go?", "why was my change refused?".

A Sovrium app is one configuration object. It describes what the app is (its data, pages, forms, sign-in and automations), and Sovrium runs it as a full-stack web application, with no application code and no build step.

## Operation

Each typed operation writes one part of that object:

- `add_entities`, `add_field`: a table under `tables`, a field in its `fields`.
- `set_access`: a table's permissions; for signed-in people it turns `auth` on.
- `add_page`, `add_summary`: a page under `pages`, a figure or chart on one.
- `add_automation`: an automation under `automations`.
- `rename_label`: a word, wherever a label shows it; no data is touched.
- `remember`: a word or rule under `glossary`.
- `where_is`: finds where something is; changes nothing.

```bash
sovrium op add_entities --json '{"entities": [{"name": "Contacts", "fields": [{"name": "Email", "kind": "email"}]}]}'
```

## Config

```yaml
name: crm # the only required key
tables:
  - name: contacts
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: email, type: email }
pages:
  - name: contacts
    path: /
    components:
      - type: table
        dataSource: { table: contacts }
```

That file gives a database table, a records API and a page that lists the contacts. Every root section, with the article that documents it, is in **The Root Sections**.

## Constraints

- You declare, Sovrium builds. Declare a relationship field and you get the foreign key, the joined queries and the record picker. Declare an automation and you get the trigger, the steps and a history of every run.
- One object drives the database, the APIs, the pages and the console, so the shape of the data is never written twice.
- Only `name` is required. Add a section when you need it.
- **Records are not a section.** They are the rows inside the tables, created and read at runtime through the records API, the MCP server and the pages. See **Records Overview**.
- Validated as a whole: Sovrium checks every section against the others before the server starts. An automation naming a missing table, an attachment field naming an undeclared bucket, or a permission naming an unknown role is refused, with the place and the fix.
- The app runs where you start it, on SQLite by default or PostgreSQL when `DATABASE_URL` is set. The data and the config stay on machines you control.

## Prove it live

`sovrium validate app.yaml` checks the file on its own and prints `Valid configuration: crm`, or every problem with its path; `sovrium start app.yaml` then serves the contacts page at `/`.

Related: **Config Files: YAML and JSON** (the formats, and `$ref` to split a config), **Schema Overview** (every root property and its options), **Quick Start** (a first app).
