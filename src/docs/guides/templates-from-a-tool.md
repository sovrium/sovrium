# Start a Template From Your Own Tool

> Scaffold the template for the tool you are leaving and import your own data into it in one command, or from an export file, and find the template that took over a retired name.

Use when the person asks: "start from my Airtable base", "make the template with my own data, not the demo", "I have a Microsoft Forms responses file", "the template `crm` no longer exists".

## Operation

No operation ships for this yet: run `sovrium init --from` in a terminal. `--from <tool>:<source>` picks the template for that tool, scaffolds it without its demo, then fetches and imports your data read-only. It reads the token from the same variable as `sovrium import fetch`:

```bash
sovrium init my-app --from airtable:<baseId>
```

## From an export file

For a tool you export as a file, scaffold with `--no-demo`, then import inside the project:

```bash
sovrium init my-app --template microsoft-forms-alternative --no-demo
sovrium import ./Responses.xlsx --from microsoft-forms --config app.yaml --write --apply
```

Zapier works the same way, with `--template zapier-alternative` and `sovrium import ./Zapfile.json --config app.yaml --write --apply`. Each tool template's `PRODUCT.md` has a "Coming from <Tool>" section. **Migrating From Another Tool** covers every source and its token.

## Constraints

- A table of yours shares a name with the template's: `--from` refuses. Follow the template's README, which uses `--prefix` instead.
- Retool workflows and classic apps come in from their export files, not `--from`.
- `--template` no longer accepts the retired names below: an old name is an unknown template, so pass the name of the template that took it over.

| Old name                                                            | Now                           |
| ------------------------------------------------------------------- | ----------------------------- |
| `crm`, `content-calendar`                                           | **airtable-alternative**      |
| `inventory`                                                         | **baserow-alternative**       |
| `expenses`                                                          | **google-sheets-alternative** |
| `assets`                                                            | **zite-alternative**          |
| `events`                                                            | **google-forms-alternative**  |
| `helpdesk`, `people`                                                | **jotform-alternative**       |
| `automation-recipes`                                                | **zapier-alternative**        |
| `docs-site`, `knowledge-base`, `intranet`, `mcp-server`, `projects` | **notion-alternative**        |
| `landing-page`, `marketing-site`, `blog`                            | **webflow-alternative**       |
| `api-only`                                                          | **supabase-alternative**      |
| `app-starter`, `company-os`                                         | **retool-alternative**        |

## Prove it live

`sovrium init` prints the import report; `sovrium start app.yaml` then shows your own records in the template's pages, not the demo's.
