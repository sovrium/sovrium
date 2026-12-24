# Anatomy of a Template

> The files a scaffolded template holds: an `app.yaml` entry point that pulls its parts in with `$ref`, the demo seed, and the agent skills every scaffold gets.

Use when the person asks: "what are all these files in my project", "where is my table defined", "split my config into several files", "what is AGENTS.md for".

## Operation

No operation ships for this yet: edit the files below. Every template is a directory with an `app.yaml` entry point. Beyond the starter, it splits its config under `config/`, one file per table or page:

```text
airtable-alternative/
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

## Config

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

## Constraints

- An object whose only key is `$ref` is replaced by that file's contents before validation, at any depth.
- Keep a small config in one file; split once you have several tables or pages. **Multi-File Configs with $ref** covers the details.

## Agent skills in every scaffold

Every scaffold gets an `AGENTS.md` for that app, a `CLAUDE.md` that imports it, and Sovrium's agent skills under `.agents/skills/` and `.claude/skills/`, matching the version you run. Run `sovrium skills` after an upgrade to refresh them. The skills teach an assistant to read `sovrium docs`, then validate, run and check its work in a browser. **Agent Skills** covers them.

## Prove it live

`sovrium validate app.yaml` resolves every `$ref` and prints `Valid configuration: <name>`.
