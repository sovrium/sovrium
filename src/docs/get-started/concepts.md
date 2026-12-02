# Core Concepts

> The anatomy of a Sovrium app: the configuration object, its root sections, and the philosophy that turns one file into a full-stack application.

A Sovrium app is one configuration object. You describe what the app is (its data, pages, forms, sign-in and automations), and Sovrium runs it as a full-stack web application.

```yaml
name: crm # the only required key
tables:
  - id: 1
    name: contacts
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

That file gives you a database table, a records API and a page that lists the contacts. You write no application code and set up no build step.

## You declare, Sovrium builds

Each section describes an outcome, and Sovrium does the work behind it. Declare a relationship field and you get the foreign key, the joined queries and the record picker. Declare an automation and you get the trigger, the steps and a history of every run.

One object drives the database, the APIs, the pages and the console, so the shape of your data is never written twice.

## The root sections

Only `name` is required. Add a section when you need it; each one has its own article.

| Section                                         | What it declares                                            | Read                                           |
| ----------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------- |
| `name`, `displayName`, `version`, `description` | The app's identity                                          | **App Metadata**                               |
| `tables`                                        | Data models and their fields                                | **Tables Overview**                            |
| `pages`                                         | Server-rendered pages built from components                 | **Pages Overview**                             |
| `forms`                                         | Forms that take submissions in                              | **Forms Overview**                             |
| `auth`                                          | Sign-in, roles and permissions                              | **Authentication Overview**                    |
| `design`                                        | Colours, type, spacing and voice                            | **Design System**                              |
| `languages`                                     | Translations with `$t:` keys                                | **Languages**                                  |
| `automations`, `actions`                        | Triggers and the steps they run                             | **Automations Overview**, **Reusable Actions** |
| `connections`                                   | Credentials for outside services                            | **Automations Overview**                       |
| `agents`                                        | AI agents acting under a role                               | **AI Overview**                                |
| `buckets`                                       | File storage                                                | **Buckets Overview**                           |
| `components`                                    | Reusable page pieces, placed with `$ref`                    | **Reusable Components**                        |
| `palette`                                       | The command palette and what it searches                    | **Command Palette**                            |
| `systemSources`                                 | Platform data a page reads without a table                  | **System Sources**                             |
| `analytics`                                     | First-party analytics without cookies                       | **Set up analytics and visitor consent**       |
| `env`                                           | Variables automations read as `$env.NAME`                   | **Environment Variables**                      |
| `redirects`, `links`                            | URL redirects and short links under `/l/`                   | **URL Redirects**, **Short Links**             |
| `llms`                                          | The `llms.txt` the app publishes                            | **Publish llms.txt**                           |
| `decisions`                                     | Decision records the app publishes                          | **Decision Records**                           |
| `admin`                                         | The operator console at `/_admin`                           | **Admin Dashboard**                            |
| `badge`                                         | The "Built with Sovrium" badge, removed with `badge: false` | **Built with Sovrium Badge**                   |

**Records are not a section.** They are the rows inside your tables, created and read at runtime through the records API, the MCP server and your pages. See **Records Overview**.

## Validated as a whole

Sovrium checks every section against the others before the server starts. An automation naming a missing table, an attachment field naming an undeclared bucket, or a permission naming an unknown role is refused, with the place and the fix. Run the same check yourself:

```bash
sovrium validate app.yaml
```

## Runs on your machines

The app runs where you start it, on SQLite by default or PostgreSQL when you set `DATABASE_URL`. Your data and your config stay on machines you control.

## Related reading

- **Config Files: YAML and JSON**: the file formats, and splitting a config across files with `$ref`.
- **Schema Overview**: every root property and its options.
- **Quick Start**: build and run your first app.
