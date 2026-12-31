# `sovrium init --from`

> **Feature Area**: CLI — start a project from the tool being left: the matching template, without its demo, with the tool's data brought in
> **Schema**: `src/cli/commands/templates-catalog.ts` (the `importFrom`, `archetype` and `formerly` keys of a catalogue entry)
> **E2E Specs**: `specs/cli/init-from-source.spec.ts`
> **Decision**: DEC-1274 (the tool-alternative template catalog), point 6; DEC-2073 (naming the template beside `--from`); DEC-2078 (records in the app's own tables)
> **Siblings**: [init](./init-command.md), [`--no-demo`](./init-no-demo.md), [old template names](./init-aliases.md), [import fetch](./import/fetch.md), [import starter pages](./import/starter-pages.md)
> **Status**: `[x]` Complete — 12 of 12 criteria green

---

## Overview

A template's catalogue entry lists the tools whose data it takes in (`importFrom`), and `sovrium import` reads that data. Without this flag the two meet only in the operator's head: scaffold the template, delete its demo, fetch a snapshot, convert it, apply it, add pages. `sovrium init <dir> --from <tool>:<source>` runs that sequence as one command:

1. the source is checked before anything is written, in this order: the tool must be one `sovrium import fetch` reads, its token variable must be set, and a template must be made to receive it;
2. the template whose catalogue entry lists the tool in `importFrom` is scaffolded into `<dir>` **without its demo** (as `--no-demo` writes it);
3. the source is fetched into `<dir>/.sovrium/import/<tool>/`, read-only;
4. the snapshot is converted with `--write --apply`, and `--pages` for a template built on the tables-base archetype, so the imported tables are in the app's navigation. A template that ships an `import.yaml` receives the records in its own tables, and a page is written only for a list it has no place for ([into the app's own tables](./import/into-template.md)).

When a step after the scaffold fails (the vendor refuses the token, the network drops), the scaffold is kept, and the command prints the two commands that finish the job by hand: the `sovrium import fetch` and the `sovrium import` it was about to run.

`--from` is refused beside the other two ways to choose a project's starting config, `--from-url` and `--from-bundle`. It is refused beside `--typescript` too, since every template ships an `app.yaml`, and beside `--no-demo`, which it always implies. Beside `--template` it is accepted, as the next section says.

### Naming the template (`--template` beside `--from`)

A tool says where the data comes from, not what it is about: one Airtable base holds a sales pipeline, another a stock list. So each tool keeps one default template, the one whose `importFrom` lists it, and `--template <name>` picks another.

The two flags meet on `sovrium init`, the command that creates an app. `sovrium import` brings data into an app that already exists: its `--from` names the tool that wrote a file, and it has no template to choose. It refuses a `--template` and names the `sovrium init` command (`-012`).

A template can receive a tool's data when it lists the tool in `importFrom`, or when it has a place for what the tool brings. What a tool brings is read from what `sovrium import fetch` reads in it, and the first line that applies decides:

| The tool brings           | Templates that can receive it                                                   | Example tools                                                                      |
| ------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| tables                    | every bundled template, except the ones built for automations and `hello-world` | Airtable, Notion, Google Sheets, Baserow, Retool Database, Supabase, Webflow, Zite |
| forms, with their answers | the templates built for forms                                                   | Typeform, Jotform, Google Forms, Tally, Fillout                                    |
| automations               | the templates built for automations                                             | n8n, Make                                                                          |

`hello-world` declares no sign-in, so no page of imported records could open in it. The tools with no API to fetch from (Zapier, Microsoft Forms, a CSV file) are outside `--from`: their person scaffolds any template with `--template`, then runs `sovrium import <file>` inside it.

In a template named with `--template`, each table the import adds gets a page, whatever the template is built on. The tool's own default keeps the rule of step 4.

### Inspiration

Baserow, NocoDB and Teable each offer "import from Airtable" as the first screen of a new workspace; Notion offers "import from Confluence, Asana, Trello". The difference here is that the destination is a finished app built for that tool's users, not an empty workspace.

## US-CLI-INIT-FROM-SOURCE: Start My App From the Tool I Am Leaving

**As a** developer leaving a tool `sovrium import` reads,
**I want to** start a project with one command naming that tool and my data in it,
**so that** I get the template made for people leaving that tool, without its demo, with my own tables, records and pages already in it.

### Configuration

```bash
# An Airtable base, in the default template for Airtable, without its demo
AIRTABLE_TOKEN=pat… sovrium init my-app --from airtable:appX9kQ2vLmN7

# The same base, in the template of your choice
AIRTABLE_TOKEN=pat… sovrium init my-stock --from airtable:appX9kQ2vLmN7 --template inventory

# If the fetch or the conversion fails, finish by hand from inside my-app
sovrium import fetch airtable:appX9kQ2vLmN7 --out .sovrium/import/airtable
sovrium import .sovrium/import/airtable --write --apply --pages
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-INIT-FROM-001        | `--from` beside `--from-url`, `--from-bundle` or `--typescript` is refused before anything is written, naming both flags                                                                                                                                                                                    | ✅     |
| CLI-INIT-FROM-002        | A `--from` whose tool `sovrium import fetch` does not read is refused before anything is written, naming the tool                                                                                                                                                                                           | ✅     |
| CLI-INIT-FROM-003        | A `--from` whose token variable is unset is refused before anything is written, naming the variable                                                                                                                                                                                                         | ✅     |
| CLI-INIT-FROM-004        | `init <dir> --from airtable:<base>` starts from the template whose `importFrom` lists `airtable`, without its demo, keeps the snapshot under `<dir>/.sovrium/import/airtable/`, brings in the base's tables and records, with a page for each table the template has no place for, and the config validates | ✅     |
| CLI-INIT-FROM-005        | When the fetch fails after the scaffold, the scaffold is kept, the command exits 1, and it prints the `sovrium import fetch` and `sovrium import` commands that finish the job                                                                                                                              | ✅     |
| CLI-INIT-FROM-006        | `init <dir> --from airtable:<base> --template <name>` starts from the named template instead, without its demo, and brings in the base's tables and records with a page for each table, in a template built for forms as in one built on tables, and the config validates                                   | ✅     |
| CLI-INIT-FROM-007        | With `--from` alone, the output names the default template that was chosen, and says to pass `--template <name>` for another and to run `sovrium templates` for the list                                                                                                                                    | ✅     |
| CLI-INIT-FROM-008        | A `--template` that cannot receive what the tool brings is refused before any request or write, in a plain sentence naming the template and the tool, with every template that can receive it and none that cannot                                                                                          | ✅     |
| CLI-INIT-FROM-009        | A former name beside `--from` (`--template baserow`) opens the template that carries it now, with the one-line notice `init --template` prints for it                                                                                                                                                       | ✅     |
| CLI-INIT-FROM-010        | A `--template` beside `--from` that names no bundled template, a GitHub repository included, is refused before any request or write, listing the templates that can receive the tool's data                                                                                                                 | ✅     |
| CLI-INIT-FROM-011        | The heading of the printed import report names the template the data landed in, default or named; its sections (what came across, what did not) are the ones `sovrium import` prints for the same snapshot and template                                                                                     | ✅     |
| CLI-INIT-FROM-012        | `sovrium import` given `--template` is refused before anything is written, naming the flag and the `sovrium init <dir> --from <tool>:<source> --template <name>` command that takes it                                                                                                                      | ✅     |
| CLI-INIT-FROM-REGRESSION | A developer starts an app from an Airtable base in one command, and can finish by hand when the fetch fails                                                                                                                                                                                                 | ✅     |

### Implementation Notes

- Every refusal happens before the first write, so a refused `init` leaves no directory behind.
- With no `--template`, the template is chosen from the catalogue alone (the first entry, in gallery order, whose `importFrom` lists the tool), so adding a template for a tool is a catalogue change and nothing else.
- `CLI-INIT-FROM-004` and `-005` read the default template for Airtable from the catalogue, never by its name. It ships an `import.yaml` that has no place for the two tables of the test's base (`Clients` could be its companies or its contacts), so each arrives as a list of its own; records that do land in a template's own tables are `CLI-IMPORT-INTO-TEMPLATE-015`.
- `CLI-INIT-FROM-006` to `-012` name templates by the slugs of the catalogue, all in the `TEMPLATES` constant of the spec file; the lists of `-008` and `-010` are read from the catalogue.
- `CLI-INIT-FROM-009`: `sovrium init --template <former name>` resolves through `formerly` (`CLI-INIT-ALIASES-004`), and the `--from` road reads the same lists.
- `CLI-INIT-FROM-011` compares each report with an import into the same template, because the wording depends on it. Into a template with an `import.yaml`, the report opens on "Your records" and has no Records or Seeded section ([`into-template.md`](./import/into-template.md), Report); into any other, it lists the seed files. Either way it tells how many records each list brought and how many accounts.
- In a template with no `import.yaml`, an imported table named like one of the template's own stops the import, as it stops `sovrium import`: the scaffold is kept and the commands to finish are printed, the second with the `--prefix` that lets it finish (`CLI-IMPORT-INTO-TEMPLATE-016`).

### Implementation References

- **Command**: `src/cli/commands/init.ts` (the flag and its refusals).
- **Template choice**: `chooseSourceTemplate` in `src/cli/commands/init/source-template.ts`, over `templateForImportTool` in `src/cli/commands/templates-catalog.ts`; the flags `--from` is refused beside are `conflictingFlagOf` in `src/cli/commands/init/from-source.ts`.
- **What a tool brings**: the `domains` of its row in `IMPORT_FETCH_SOURCES`, `src/domain/models/import/import-source.ts`.
- **Report**: `renderImportReport` in `src/cli/commands/import/report-text.ts`.
- **Fetch and conversion**: `src/cli/commands/import/fetch.ts` and `src/cli/commands/import.ts`.
- **Manual**: `src/cli/commands/cli-init-from-tool.docs.md`.

---

## Coverage Summary

| User Story              | Title                                   | Spec Count        | Status   |
| ----------------------- | --------------------------------------- | ----------------- | -------- |
| US-CLI-INIT-FROM-SOURCE | Start My App From the Tool I Am Leaving | 12 + 1 regression | Complete |
