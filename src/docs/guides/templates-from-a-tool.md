# Start a Template From Your Own Tool

> Scaffold the template for the tool you are leaving and import your own data into it in one command, or from an export file, and find the template that took over a retired name.

Use when the person asks: "start from my Airtable base", "make the template with my own data, not the demo", "I have a Microsoft Forms responses file", "the template `helpdesk` no longer exists".

## Operation

No operation ships for this yet: run `sovrium init --from` in a terminal. `--from <tool>:<source>` picks the template for that tool, or the one named with `--template`, scaffolds it without its demo, then fetches and imports your data read-only. It reads the token from the same variable as `sovrium import fetch`:

```bash
sovrium init my-app --from airtable:<baseId>
sovrium init my-stock --from airtable:<baseId> --template inventory
```

## From an export file

Scaffold with `--no-demo`, then import inside the project:

```bash
sovrium init my-app --template staff-requests --no-demo
sovrium import ./Responses.xlsx --from microsoft-forms --config app.yaml --write --apply
```

Zapier works the same way, with `--template automations` and `sovrium import ./Zapfile.json --config app.yaml --write --apply`. The `invoicing` template takes the CSV files of any tool: your clients, your products, then your past invoices. Use the **Import** button of each page, or the terminal:

```bash
sovrium init my-app --template invoicing --no-demo
sovrium import ./clients.csv --config app.yaml --write --apply
```

The page matches the names the app shows, and you pick the rest. The terminal also reads the other names in `import.yaml`; add your own there. To bring the same list in again from the terminal, set `identifiedBy` first: **Importing Again Without Losing Edits**.

The `social-media` template takes a CSV file of your posts: press **Bring in posts** on its Posts page. A post still to come arrives on hold; one the file says is out arrives published.

The project's `PRODUCT.md` has a "Coming from <Tool>" section for each tool its template takes data from. **Migrating From Another Tool** covers every source and its token.

## Constraints

- Refused by `social-media`: a post that arrives `Planned`. Bring it in on hold, then plan it.
- A table of yours shares a name with the template's: its records go into that table when the template ships an `import.yaml`. Otherwise `--from` stops and prints a command with `--prefix`.
- Retool workflows and classic apps come in from their export files, not `--from`.
- `--template` no longer accepts the retired names below: an old name is an unknown template, so pass its new name.

| Old name                                                | Now                  |
| ------------------------------------------------------- | -------------------- |
| `assets`                                                | **equipment-loans**  |
| `events`                                                | **registrations**    |
| `helpdesk`, `people`                                    | **client-intake**    |
| `content-calendar`                                      | **social-media**     |
| `automation-recipes`                                    | **automations**      |
| `docs-site`, `knowledge-base`, `intranet`, `mcp-server` | **projects**         |
| `landing-page`, `marketing-site`, `blog`                | **website**          |
| `api-only`                                              | **backend**          |
| `app-starter`, `company-os`                             | **order-management** |

## Prove it live

`sovrium init` prints the import report; `sovrium start app.yaml` then shows your own records in the template's pages, not the demo's.
