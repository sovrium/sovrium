# Anatomy of a Template

> The files a scaffolded template holds: an `app.yaml` entry point that pulls its parts in with `$ref`, the demo seed, and the agent skills every scaffold gets.

Use when the person asks: "what are all these files in my project", "where is my table defined", "split my config into several files", "what is AGENTS.md for".

## Operation

No operation ships for this yet: edit the files below. Every template is a directory with an `app.yaml` entry point. Each first key of the app has its file under `config/`: one per table, page, form, automation or bucket, and one for the sign-in, the design or the variables (`config/env.yaml`). An edit operation adds to it the same way. The `crm` template:

```text
crm/
├── app.yaml                 # Entry point; references everything via $ref
├── config/
│   ├── auth.yaml            # Sign-in strategies, roles
│   ├── design.yaml          # The design system
│   ├── languages.yaml       # Every word on screen, per language
│   ├── notifications.yaml   # What reaches a person in the bell
│   ├── tables/              # One file per table: companies.yaml, contacts.yaml
│   ├── pages/               # One file per page: today.yaml, contacts.yaml
│   ├── forms/               # One file per form
│   ├── automations/         # One file per automation
│   └── components/          # Parts several pages share
├── library/                 # Blocks written by sovrium library add
├── import.yaml              # Other names your columns may have in an import
├── seed/                    # The demo records, loaded by sovrium seed
└── public/                  # Static assets (favicon, images)
```

The `invoicing` template also has a `templates/` folder: the HTML of the invoice and of the email that carries it.

## Config

`app.yaml` pulls each part in with `$ref`:

```yaml
name: quillmoor

auth:
  $ref: ./config/auth.yaml

design:
  $ref: ./config/design.yaml

tables:
  - $ref: ./config/tables/companies.yaml
  - $ref: ./config/tables/contacts.yaml

pages:
  - $ref: ./config/pages/today.yaml
  - $ref: ./config/pages/contacts.yaml
```

## Constraints

- An object whose only key is `$ref` is replaced by that file's contents before validation, at any depth.
- **Multi-File Configs with $ref** says which part goes in which file.

## Agent skills in every scaffold

Every scaffold gets an `AGENTS.md` for that app, a `CLAUDE.md` that imports it, and Sovrium's agent skills under `.agents/skills/` and `.claude/skills/`, matching the version you run. Run `sovrium skills` after an upgrade to refresh them. The skills teach an assistant to read `sovrium docs`, then validate, run and check its work in a browser. **Agent Skills** covers them.

## Prove it live

`sovrium validate app.yaml` resolves every `$ref` and prints `Valid configuration: <name>`.
