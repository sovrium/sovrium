# `sovrium import --pages` — starter pages

> **Feature Area**: CLI — migrate an app out of another tool: a page per imported table
> **Schema**: `src/domain/models/import/import-report.ts` (the report), the `pages[]` entries of the operator's config
> **E2E Specs**: `specs/cli/import/starter-pages.spec.ts`
> **Decision**: DEC-1274 (the tool-alternative template catalog), point 6; DEC-1275 (starter pages are never public); DEC-1276 (imported tables in the navigation)
> **Siblings**: [tables](./tables.md), [data](./data.md), [pages](./pages.md)
> **Status**: `[x]` Complete

---

## Overview

Without `--pages`, an import writes tables and their records, and nothing a person browsing the app can open: an imported table is visible in the operator console at `/_admin` and nowhere else. For someone migrating out of Airtable, Baserow or a spreadsheet, the first thing they look for is the grid they left, and it is not in the app.

`--pages` writes one **starter page** per imported table, at `/<table>`: a heading, the table's records in a grid, and a record opening in a sheet with its fields. It is the smallest page that makes the import visible, and the operator then reshapes it like any other page. A starter page requires sign-in, and the import grants no table a wider read than the config already gives it. An import never makes records public: in a config that declares no `auth` block, `--pages` is refused before anything is written, naming the two ways forward (add an `auth` block, or import without `--pages`). A public directory of imported records stays possible, written by hand: a `read: all` grant on the table and a page of one's own.

A starter page never overwrites anything. When the config already holds a page at that path, the page is kept as it was, the starter page is skipped, and the report says so. `--pages` adds pages for the tables an import writes, so it is refused beside an `--only` that writes no table.

The [pages](./pages.md) story is a different thing: it converts the pages of a site or app export (a Webflow site, a Notion workspace). Starter pages are built from tables, for sources that have no pages to convert.

### Inspiration

Baserow and NocoDB open every imported table in a grid straight away; Airtable's own CSV import lands in a grid view. The grid is the shape a migrating user recognises, and the starter page gives it to them inside the app rather than only in an admin console.

## US-CLI-IMPORT-STARTER-PAGES: See My Imported Tables in the App

**As a** developer migrating an app out of a table tool,
**I want to** ask the import for a page per imported table,
**so that** the data I brought in is in the app's navigation, in a grid I recognise, the moment the import finishes.

### Configuration

```bash
# Tables, records and a page per table
sovrium import ./contacts.csv --config app.yaml --write --apply --pages

# The pages the import writes, in the report
sovrium import ./contacts.csv --config app.yaml --pages --json | jq '.starterPages'
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-STARTER-PAGES-001        | `--write --pages` adds a `pages[]` entry at `/<table>` for every imported table, each bound to its table, and the written config validates; the same import without `--pages` adds no page                                                                                                                                                                                                  | ✅     |
| CLI-IMPORT-STARTER-PAGES-002        | A page the config already holds at a starter page's path is kept unchanged, the starter page is skipped, and the report lists an unmapped note of kind `page` naming the path                                                                                                                                                                                                               | ✅     |
| CLI-IMPORT-STARTER-PAGES-003        | `--pages` beside an `--only` that names no `tables` is refused before anything is written, naming both flags                                                                                                                                                                                                                                                                                | ✅     |
| CLI-IMPORT-STARTER-PAGES-004        | The `--json` report carries `starterPages`, one `{ table, path }` per starter page, in the dry run and in the write alike, and has no `starterPages` when `--pages` is absent                                                                                                                                                                                                               | ✅     |
| CLI-IMPORT-STARTER-PAGES-005        | A starter page requires sign-in, and the import adds no read grant to the table it shows                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-IMPORT-STARTER-PAGES-006        | After `--write --apply --pages`, the running app serves a signed-in person `/<table>` with the imported records in a grid, and opening a record shows its fields                                                                                                                                                                                                                            | ✅     |
| CLI-IMPORT-STARTER-PAGES-007        | In a config that declares no `auth` block, `--pages` is refused before anything is written, in the dry run and the write alike, naming `--pages` and `auth`; the same import without `--pages` still runs                                                                                                                                                                                   | ✅     |
| CLI-IMPORT-STARTER-PAGES-008        | When every page showing one of the config's own tables includes the same shell partial first (a `$ref` to the same file), the starter page includes it first too; a page showing no table, such as a sign-in page, does not count, and a config whose table pages share no shell gets a bare starter page                                                                                   | ✅     |
| CLI-IMPORT-STARTER-PAGES-009        | When the table pages include the shared shell nested inside a frame (the same `$ref` at the same position under the same containers), the starter page reproduces the first table page's frame: its containers down to the shell with their element and props, the shell in the same place, and the starter heading and grid after the shell inside the frame; the written config validates | ✅     |
| CLI-IMPORT-STARTER-PAGES-REGRESSION | A developer imports a CSV with starter pages and browses the records in the app                                                                                                                                                                                                                                                                                                             | ✅     |

### Implementation Notes

- The starter pages are planned from the mapped tables, before the single AppSchema decode every import goes through, so a page the config would refuse is refused with the rest of the import and nothing is written.
- `starterPages` is a top-level key of the report, beside `tables`, `data` and `pages`: `[{ "table": "contacts", "path": "/contacts" }]`. A skipped page is not in it; it is in `unmapped`, with `kind: page`.
- The page is written into the config file the tables are written into, as a `pages[]` entry.
- **Why the frame, not the whole page (009).** Every tables-base template nests its shell inside one full-height container, so a shell recognised only at the top level of `components` leaves the starter page bare in those templates. Copying the first table page whole, with only its table swapped, would not work: its toolbar, filter bindings, columns and record sheet name the other table's fields and blocks, so the copy would either fail validation or show the wrong fields. The frame is what the table pages share; the content stays the starter page's own.
- The `auth` refusal is checked with the other request refusals, before the snapshot is read, so a refused run writes nothing and costs nothing.

### Implementation References

- **Request**: `src/cli/commands/import/request.ts` (the flag and the `--only` refusal).
- **Planning**: `src/cli/commands/import/plan.ts`, beside `src/cli/commands/import/plan-pages.ts`.
- **Page shape**: modelled on the record sheet library block, `src/library/block/record-sheet.ts`.
- **Report**: `src/domain/models/import/import-report.ts` (`starterPages`, and `page` among the `unmapped` kinds).
- **Manual**: a paragraph in "What lands where" of `src/cli/commands/cli-import.docs.md`.

---

## Coverage Summary

| User Story                  | Title                             | Spec Count       | Status   |
| --------------------------- | --------------------------------- | ---------------- | -------- |
| US-CLI-IMPORT-STARTER-PAGES | See My Imported Tables in the App | 9 + 1 regression | Complete |
