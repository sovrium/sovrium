# Quick Start

> Scaffold a project with one command, run it on your machine, and watch the page reload when you edit its config.

Use when the person asks: "make me a new app", "start a project from scratch", "run my app on my computer", "show me something working".

## Operation

The person's AI runs three commands: install (macOS or Linux; Windows, Homebrew and Docker are in **Installation**), create the project, run it.

```bash
curl -fsSL https://sovrium.com/install | sh
sovrium init my-app
cd my-app
sovrium dev
```

The home page heading below has no typed operation: no operation ships for this yet, edit the config below.

## Config

`sovrium init` writes `app.yaml`, which names a file for each part: sign-in by email and password, sign-up closed, and the languages. Add a page at `/` and save:

```yaml
name: my-app
description: A Sovrium application
languages:
  $ref: ./config/languages.yaml
auth:
  $ref: ./config/auth.yaml
pages:
  - name: Home
    path: /
    components:
      - { type: text, element: h1, content: Hello from my app }
```

## What `init` writes

```text
my-app/
├── app.yaml        # the app and the list of its files: start here
├── config/         # one file per part: auth.yaml, languages.yaml
├── AGENTS.md       # how an AI works on this app
├── CLAUDE.md       # imports AGENTS.md
├── PRODUCT.md      # what the app is for
├── .mcp.json       # connects an AI tool to sovrium mcp
├── .agents/skills/ # agent skills for editing the config
├── .claude/        # the same skills, for Claude Code
├── public/         # static files, served at /
├── .env.example    # every optional environment variable
└── .gitignore
```

## Constraints

- `sovrium dev` finds `app.yaml` in the folder, reloads when you save, and opens the app in the browser.
- Each `sovrium dev` run starts from fresh seed data, so records added during a session are not kept. Real data lives under `sovrium start`.
- `app.yaml already exists`: `init` never writes over a config. Pick another folder, or add `--force` to replace it: a copy is kept, see **Config History and Reset**.
- Port 3000 busy: Sovrium starts on a free port and prints that address instead. Set `PORT` to choose one; a port you set that is busy stops the start.
- No browser opened: over SSH, in a container or with `--no-open`, nothing opens. Open the `App` address yourself.
- `Sovrium refused this configuration`: the next lines name the problem and where it is, such as `at pages[0].components[0]`. The last good version keeps running. Fix the file and save again.
- Production, TypeScript and templates: **Start a Project in TypeScript or From a Template**.

## Prove it live

`sovrium dev` prints:

```console
  ✓ Mode: development
  ✓ Database: SQLite (./.sovrium/dev/database.db)
  ✓ Server ready in 754ms

  → App: http://localhost:3000
```

The browser shows a welcome page with the app's name, and a `Sign in` row prints a development account to use. After the page edit, the terminal prints `Server reloaded` and the open page shows the heading. Stop the session with Ctrl+C.
