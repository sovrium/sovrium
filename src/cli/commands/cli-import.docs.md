# Migrating From Another Tool

> Move tables, records, automations, forms and pages out of another tool with one read-only fetch and one offline conversion you can preview and repeat.

Use when the person asks: "move my Airtable base into Sovrium", "bring my spreadsheet across", "migrate our n8n workflows", "import the Typeform and its answers".

## Operation

No typed operation imports: the person's AI runs `sovrium import`, in two stages.

```bash
export AIRTABLE_TOKEN=pat…
sovrium import fetch airtable:appX9kQ2vLmN7 --out .sovrium-imports/crm  # 1. read the tool, once
sovrium import .sovrium-imports/crm --config app.yaml                   # 2. preview the conversion
sovrium import .sovrium-imports/crm --config app.yaml --write --apply   # 3. write, then seed
```

```text
Usage: sovrium import fetch <source-uri> [--out <dir>] [--token-env <VAR>] [--only <parts>] [--skip-attachments]
       sovrium import <snapshot | file> [--config <file>] [--from <tool>] [--only <parts>]
                      [--dry-run | --write] [--apply] [--pages] [--prefix <p>] [--json | --ci] [--report <file>]
```

Then read the report and switch on the automations one by one. Each stage has its page: [Fetching a Snapshot](/en/docs/cli-import-fetch), [Converting an Import](/en/docs/cli-import-convert), [Seeding an Import and Reading Its Report](/en/docs/cli-import-report). For a new project, `sovrium init <dir> --from <source-uri>` does both into a template: see **Starting From a Tool You Use**. `sovrium import` itself refuses `--template`.

## Which page for which tool

| Tool                                                     | Page                                                  |
| -------------------------------------------------------- | ----------------------------------------------------- |
| CSV, XLSX                                                | [Tables and records](/en/docs/cli-import-tables)      |
| XML, ODS, XLS                                            | [Spreadsheet files](/en/docs/cli-import-files)        |
| Google Sheets, Zapier Tables                             | [Sheets](/en/docs/cli-import-sheets)                  |
| Airtable                                                 | [Airtable](/en/docs/cli-import-airtable-notion)       |
| Notion databases                                         | [Notion](/en/docs/cli-import-notion)                  |
| Baserow, Retool Database                                 | [Baserow, Retool](/en/docs/cli-import-baserow-retool) |
| Webflow CMS, Zite                                        | [Webflow CMS, Zite](/en/docs/cli-import-webflow-zite) |
| Supabase: tables, access rules, users, buckets           | [Supabase](/en/docs/cli-import-databases)             |
| automations: n8n, Make, Zapier, Retool, Baserow, Webflow | [Automations](/en/docs/cli-import-automations)        |
| forms and responses: Typeform, Tally, Fillout, Webflow   | [Forms](/en/docs/cli-import-forms)                    |
| forms and responses: Jotform, Google, Microsoft          | [More forms](/en/docs/cli-import-forms-more)          |
| a form from a PDF, Word, Markdown or picture file        | [Documents](/en/docs/cli-import-form-documents)       |
| pages: Notion, Webflow, Retool classic exports           | [Pages](/en/docs/cli-import-pages)                    |

## Constraints

- Not read by the import, and named in the report: Airtable automations, Interfaces and scripts, Notion automations, Webflow Logic, and any tool's passwords.
- Refused: a Retool JSON app export, a pre-ToolScript export, and `--from airtable-interfaces`.
- An app with an `import.yaml` beside its config takes the records in its own tables: see **Importing Into the App's Own Tables**.
- Refused: a config key written twice. Merge the two, then import again.
- Refused: an unknown key in `import.yaml`. Correct it.
- `import` runs only from the command line, never over HTTP, in `/_admin` or in the desktop app.

## Prove it live

The preview prints the report and writes nothing. After `--write --apply`, `sovrium start` serves the records.
