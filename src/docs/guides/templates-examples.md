# Templates & Examples

> Start from a working app: the starter, and one template per job or tool, each with a demo you can try at once and a way to bring your own data across.

Use when the person asks: "start me from a ready-made app", "give me something like Airtable to begin with", "a demo I can click through", "create a new project".

## Operation

No operation ships for this yet: run `sovrium init` in a terminal. Each template is a runnable project with a demo to try at once. `sovrium templates` lists them.

```bash
sovrium init my-app --template crm
cd my-app
SOVRIUM_SEED_PASSWORD=choose-a-password sovrium seed app.yaml   # the demo accounts and records
sovrium start app.yaml
```

## Scaffolding a project

`sovrium init` copies a template into a new or current directory. With no `--template`, it uses `hello-world`.

```bash
# Default (hello-world, agent bundle included)
sovrium init my-app

# Choose a template
sovrium init my-app --template survey

# The same template, without its demo data
sovrium init my-app --template crm --no-demo
```

`sovrium validate app.yaml` checks the config without starting. **Project Commands** lists every `init` flag. **Which Template to Start From** describes each template; **Start a Template From Your Own Tool** brings your data in as you scaffold.

## Constraints

- A renamed template still opens by its former names, with a notice saying to pass the new one, until the next minor release: `airtable` and `airtable-alternative` open `crm`, `baserow` and `baserow-alternative` open `inventory`.
- Older names such as `helpdesk` or `blog` are retired: `--template` answers them as unknown templates. **Start a Template From Your Own Tool** maps each to the template that took it over.

## Learning path

1. **hello-world**: the minimal shape of a config and the `pages` array. One page that says the app runs and shows the lines that make it.
2. **crm**: linked tables, four roles, two languages, the same deals as a board, a list and a calendar, and automations that plan the next call.
3. **invoicing**: lines typed under a quote, totals, papers to print, and buttons that change what a record allows.
4. **social-media**: one post with a version for each network, automations that keep them in step, rules that say what is missing, and an email the evening before.
5. **survey** or **registrations**: a form that writes into a table, asked in steps.
6. **automations**: automations, their triggers and steps, and the run history.
7. **website**: a public site whose content lives in tables, with a page per record.
8. **backend**: Sovrium headless, as a REST backend with row rules and API keys.
9. **order-management**: approvals, settings and every way to sign in, in one back office.

## Prove it live

After `sovrium start app.yaml`, the app answers on `http://localhost:3000`, and the demo accounts the seed printed sign in.

## Next

- **Quick Start**: zero to running app, in YAML or in TypeScript.
- **Anatomy of a Template**: the files a template holds, and the agent skills every scaffold gets.
- **Configuration Files**: YAML, JSON, TypeScript, and `$ref` multi-file composition.
- **CLI Overview**: `sovrium init` and the full command surface.
- **MCP Overview**: how an app's tables reach your AI assistant, as the `projects` template's do.

Product names such as Airtable, Notion or Zapier are trademarks of their respective owners. Sovrium is not affiliated with, endorsed by or sponsored by them; the names are used only to identify the products Sovrium can replace or import data from.
