# Templates & Examples

> Start from a working app: the starter, and one template per tool Sovrium imports from, each with a demo you can try at once and a way to bring your own data across.

Use when the person asks: "start me from a ready-made app", "give me something like Airtable to begin with", "a demo I can click through", "create a new project".

## Operation

No operation ships for this yet: run `sovrium init` in a terminal. Each template is a runnable project named `<tool>-alternative` after the tool it replaces, with a demo to try at once. `sovrium templates` lists them.

```bash
sovrium init my-app --template airtable-alternative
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
sovrium init my-app --template typeform-alternative

# The same template, without its demo data
sovrium init my-app --template airtable-alternative --no-demo
```

`sovrium validate app.yaml` checks the config without starting. **Project Commands** lists every `init` flag. **Which Template to Start From** describes each template; **Start a Template From Your Own Tool** brings your data in as you scaffold.

## Constraints

- The templates were first named after the tool alone (`airtable`, `notion`…). Those names still scaffold the template that replaced them, with a notice saying to pass the new name, until the next minor release (0.52).
- Older names such as `crm` or `blog` are retired: `--template` answers them as unknown templates. **Start a Template From Your Own Tool** maps each to the template that took it over.

## Learning path

1. **hello-world**: the minimal shape of a config and the `pages` array. One page that says the app runs and shows the lines that make it.
2. **airtable-alternative**: tables, links, auth, and the same records as a grid, a board and a calendar.
3. **typeform-alternative** or **google-forms-alternative**: a form that writes into a table, asked in steps.
4. **zapier-alternative** or **n8n-alternative**: automations, their triggers and steps, and the run history.
5. **webflow-alternative**: a public site whose content lives in tables, with a page per record.
6. **supabase-alternative**: Sovrium headless, as a REST backend with row rules and API keys.
7. **retool-alternative**: approvals, settings and every way to sign in, in one back office.

## Prove it live

After `sovrium start app.yaml`, the app answers on `http://localhost:3000`, and the demo accounts the seed printed sign in.

## Next

- **Quick Start**: zero to running app, in YAML or in TypeScript.
- **Anatomy of a Template**: the files a template holds, and the agent skills every scaffold gets.
- **Configuration Files**: YAML, JSON, TypeScript, and `$ref` multi-file composition.
- **CLI Overview**: `sovrium init` and the full command surface.
- **MCP Overview**: how an app's tables reach your AI assistant, as the `notion-alternative` template's do.

Product names such as Airtable, Notion or Zapier are trademarks of their respective owners. Sovrium is not affiliated with, endorsed by or sponsored by them; the names are used only to identify the products Sovrium can replace or import data from.
