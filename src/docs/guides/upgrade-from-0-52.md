# Upgrade from 0.52: start here

> The order in which to take an app from Sovrium 0.52 to 0.53, and which page says what changes for what you use.

Use when the person asks: "update my app to 0.53", "what changes between 0.52 and 0.53?", "is it safe to update?", "what should I check after the update?".

## Operation

No operation ships for this yet: check the config with the new version, then start it.

```bash
sovrium backup                      # with 0.52: the way back
sovrium update
sovrium validate app.yaml           # names each config to correct
sovrium migrate app.yaml --dry-run  # says what the start would change, and changes nothing
sovrium restart app.yaml            # sovrium reload does not take a new version
```

## Upgrading from 0.52 to 0.53: the order

- **Update with the config you run today, start, then edit.** When no table changed, the start removes no value. The questions about lost values concern your next edit of a table.
- **`sovrium validate` first.** 0.53 refuses six configs that 0.52 started with a warning, and two places it did not look at: **Upgrade from 0.52: refused configs**.
- **On PostgreSQL, before anyone adds a record**, read **Upgrade from 0.52: PostgreSQL**: 0.52 could save a record without its automatic number, or leave a table that refuses every new record.
- **Restart the server.** Until then it runs 0.52, and a `sovrium reload` or an operation sent to it can miss its answer: **Upgrade from 0.52: templates and commands**.

## Read next, for what you use

- You edit your tables, their fields or their choices: **Upgrade from 0.52: tables and fields**.
- Row rules, roles given on one record, or a table in an outside database: **Upgrade from 0.52: roles and row rules**.
- PostgreSQL: **Upgrade from 0.52: PostgreSQL**.
- Pages, views and forms, an app without sign-in above all: **Upgrade from 0.52: pages, views and forms**.
- One page per record, or signatures: **Upgrade from 0.52: record pages and signatures**.
- Automations, and the buttons that start them: **Upgrade from 0.52: automations and buttons**.
- A program or a page that reads a run's result, automations started by received emails (what their code calls, how long their runs are kept), or variables from a secret store: **Upgrade from 0.52: what a run answers and calls**.
- `SOVRIUM_EGRESS_ALLOW_HOSTS`, exports, imports, invitations, purges, or a program of yours that calls the app: **Upgrade from 0.52: files, invitations and requests**.
- The AI in the desktop app, `sovrium op` or `sovrium mcp`: **Upgrade from 0.52: the AI editor**.
- Templates, `sovrium init`, `sovrium update`, scripts around the command line: **Upgrade from 0.52: templates and commands**.

From 0.51, read **Upgrade from 0.51: what can stop the start** first: its changes apply too.

## Prove it live

`sovrium validate app.yaml` run with 0.53 prints `Valid configuration: <app name>`, and after the restart the app's pages and records answer as before.
