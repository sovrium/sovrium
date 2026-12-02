# Quick Start

> Scaffold a project with one command, run it on your machine, and watch the page reload when you edit its config.

Build a first app on your machine. You install the binary, scaffold a project with `sovrium init`, run it with `sovrium dev`, then change its config and watch the page reload.

## 1. Install Sovrium

On macOS or Linux, one command installs the binary. Windows, Homebrew and Docker are in **Installation**.

```bash
curl -fsSL https://sovrium.com/install | sh
```

## 2. Create a project

`sovrium init` makes the folder and writes a starter project into it.

```bash
sovrium init my-app
cd my-app
```

```text
my-app/
├── app.yaml        # the whole app: start here
├── CLAUDE.md       # how an AI agent should work on this app
├── .claude/        # agent skills for editing the config
├── PRODUCT.md      # what the app is for, read by design agents
├── DESIGN.md       # its design system, read by design agents
├── .impeccable/
├── public/         # static files, served at /
├── .env.example    # every optional environment variable
└── .gitignore
```

`app.yaml` starts with two lines:

```yaml
name: my-app
description: A Sovrium application
```

## 3. Run it

`sovrium dev` starts the app for local work. It finds `app.yaml` in the folder, reloads when you save, and opens the app in your browser.

```bash
sovrium dev
```

```console
  ✓ Mode: development
  ✓ Database: SQLite (./.sovrium/dev/database.db)
  ✓ Server ready in 754ms

  → App: http://localhost:3000
```

You see a welcome page with your app's name. Once the app declares `auth`, a `Sign in` row also prints an account to use.

Each `sovrium dev` run starts from fresh seed data, so records you add during a session are not kept. Real data lives under `sovrium start`.

## 4. Edit the home page

Add a page at `/` to `app.yaml`, then save.

```yaml
name: my-app
description: A Sovrium application

pages:
  - name: Home
    path: /
    components:
      - type: text
        element: h1
        content: Hello from my app
```

The terminal prints `Server reloaded`, and the open page reloads with your heading. Stop the session with Ctrl+C.

:::details When `init` or `dev` stops

- **`app.yaml already exists`.** `init` never writes over a config. Pick another folder, or add `--force` to overwrite it.
- **Port 3000 is busy.** Sovrium starts on a free port and prints that address instead. Set `PORT` to choose one: a port you set that is busy stops the start.
- **No browser opened.** Over SSH, in a container or with `--no-open`, nothing opens. Open the `App` address yourself.
- **`Sovrium refused this configuration`.** The next lines name the problem and where it is, such as `at pages[0].components[0]`. The last good version keeps running. Fix the file and save again.

:::

## Run it in production

`sovrium start` runs the app on its real data, kept in `.sovrium/` between runs. Use it on a server, behind a supervisor or in a container. **Installation** covers managed hosts and Docker, and **The Dev Session** covers everything `sovrium dev` does.

## Write the config in TypeScript

`--typescript` writes `app.ts` instead of `app.yaml`, with `sovrium.d.ts` and `tsconfig.json` beside it. Your editor then completes every property and flags a wrong value.

```bash
sovrium init my-app --typescript
```

```typescript
import type { AppConfig } from 'sovrium'

export default {
  name: 'my-app',
  description: 'A Sovrium application',
} satisfies AppConfig
```

`sovrium dev` runs it the same way. See **TypeScript Configs**.

## Start from a template

`sovrium templates` lists the bundled templates. Each one is a complete app to adapt, such as a database, a survey or a website.

```bash
sovrium templates
sovrium init my-tables --template airtable
```

Every option of `init`, including GitHub templates and imports from a tool you use today, is in **Project Commands**.

## What next?

- **Installation**: other systems, Docker, managed hosts and the database.
- **Core Concepts**: the anatomy of a Sovrium app.
- **Pages Overview**: the component types pages are built from.
- **Tables Overview**: field types, permissions and indexes.
- **Theme Overview & Colors**: colours, fonts, spacing and design tokens.
