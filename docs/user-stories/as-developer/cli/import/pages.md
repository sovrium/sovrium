# `sovrium import` — pages

> **Feature Area**: CLI — migrate an app out of another tool: its pages, as new Sovrium pages
> **Schema**: `src/domain/models/app/design/adapters/pages/migrate/migrated-page-mapping.ts` (the shared vocabulary), `src/domain/models/app/design/adapters/pages/migrate/webflow-page-mappings.ts`, `src/domain/models/app/design/adapters/pages/migrate/retool-classic-page-mappings.ts` and `src/domain/models/app/design/adapters/pages/migrate/notion-page-mappings.ts` (one table per source), `src/domain/models/app/design/adapters/pages/migrate/migrated-pages-report.ts` (the report's `pages` section)
> **E2E Specs**: `specs/cli/import/pages.spec.ts`
> **Decision**: ADR-022 amendment A14, pages part, bounds 1 to 6; DEC-750 (Webflow table), DEC-751 (Retool classic table), DEC-752 (Notion table), DEC-753 (the pages section and its refusals)
> **Siblings**: [fetch](./fetch.md), [tables](./tables.md), [data](./data.md), [automations](./automations.md), [forms](./forms.md)
> **Status**: `[x]` Complete

---

## Overview

The pages of a site or an app built in another tool become **new** Sovrium pages. `sovrium import` reads the export file the operator downloaded from that tool, maps each foreign component through one committed table per source, and writes the pages into the config beside the rest of the migrated app.

```bash
sovrium import ./notion-export.zip --config app.yaml                     # preview the pages (the default)
sovrium import ./lending.webflow.zip --config app.yaml --write           # write a Webflow site's pages
sovrium import ./inventory.zip --from retool-classic --config app.yaml --write
```

### Three sources, each from an export file

| Source              | Export the operator downloads                                       | Read against                     |
| ------------------- | ------------------------------------------------------------------- | -------------------------------- |
| Notion              | the workspace or page export ZIP, HTML first, Markdown otherwise    | `notion/2026-10-19`              |
| Webflow             | the site-export ZIP (paid Workspace plans): one HTML file a page    | `webflow/2.2.2`                  |
| Retool classic      | the ToolScript ZIP, from Retool Cloud or self-hosted 3.6.0 or later | `retool/classic-2026-10-19`      |
| Airtable Interfaces | none: Airtable offers no file export of an Interface                | `airtable-interfaces/2026-10-19` |

Each source is read against a sample pinned under its `export-sample/` folder: licensed exports for Retool classic, and samples written for this repository in the shape Webflow and Notion export.

Pages are never fetched: no API is called for a page, an asset or a link. A Retool JSON app export is refused: its app state is Transit-encoded and undocumented, and the ToolScript ZIP, which Retool Cloud exports too, carries the same app. An export from before ToolScript is refused naming the releases that write it. **Airtable Interfaces** is not a page source: Airtable offers no file export of an Interface, and the refusal says so.

### What becomes what

| Source                                                   | Sovrium                                                                             |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| a page (an HTML file, a Retool app, a Notion page)       | a new page entry, every node with a fresh `key`                                     |
| a Notion sub-page                                        | a page of its own under its parent's path, linked where it sat                      |
| a container, section, stack, column list                 | `container`, `flex` or `grid`, its layout on the spacing scale                      |
| a heading, a paragraph, a quote                          | a `text` node at the right element                                                  |
| a table, a tab set, a callout, a toggle, a divider, code | `table`, `tabs`, `alert`, `collapsible`, `separator`, `code`                        |
| a Webflow form                                           | a `form` node whose `formRef` names a form entry, with no responses                 |
| a Retool form                                            | an unbound `form` node                                                              |
| a binding (`{{ }}`, a CMS collection list, a mention)    | nothing: the node arrives unbound and the expression is listed verbatim             |
| a component the table does not hold                      | nothing: it is reported where it sat                                                |
| a layout value on no spacing step                        | nothing: it is reported with the nearest step                                       |
| a Notion inline database                                 | nothing on the page: it is named for the data migration                             |
| the Webflow site's variables                             | named in the report, for `sovrium design-system import` to read from the stylesheet |

### Never merged, never guessed

- **New pages only.** A page whose name the config already holds is refused, and the page already there is never touched. A page migration has nothing to match: the source tool never saw a Sovrium node.
- **Nothing is approximated.** A component the table does not hold, a kit type whose required value the source keeps behind a binding, and a value off the scale are all reported. None becomes the nearest thing that would validate.
- **No template, no library block.** Repeated structure is written in place.
- **One decode, before any write.** The pages, their forms and the forms' responses tables are validated together against the whole app first. A page whose form reference resolves to no form is refused, and so is anything that would fail `sovrium validate`; nothing is written then.
- **Structure, not pixels.** A migrated page is held to its source on node types, nesting and counts. It is drawn in the app's own design system, not the source tool's look.

### Inspiration

- **Webflow's code export** is the site's own escape hatch: static HTML and CSS, without the CMS. Reading it is what lets a site leave without an API.
- **Retool's ToolScript** made classic apps diffable for source control, which also makes them readable offline.
- **Notion's HTML export** keeps every block type, where its Markdown export falls back to raw HTML for some.

---

## US-CLI-IMPORT-PAGES: Bring the Pages of the Tool I Am Leaving Into My App

**As a** developer leaving Webflow, Retool or Notion,
**I want to** turn the pages I built there into new Sovrium pages with one command I can preview first,
**so that** I start from the structure I already have, and every binding, gap and value that did not carry across is listed for me to finish.

### Configuration

```bash
sovrium import ./site.webflow.zip --config app.yaml                       # preview
sovrium import ./site.webflow.zip --config app.yaml --write               # write pages and forms
sovrium import ./app.zip --from retool-classic --config app.yaml --write  # a ToolScript ZIP
sovrium import ./notion-export.zip --config app.yaml --json               # the report as JSON
sovrium design-system import ./site/css/site.webflow.css --from css --config app.yaml   # the site's tokens
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                     | Status |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-PAGES-001 | Each page of a Webflow site export becomes a new page with fresh node keys                                                                                                    | ✅     |
| CLI-IMPORT-PAGES-002 | A Retool classic ToolScript app becomes a new page with fresh node keys                                                                                                       | ✅     |
| CLI-IMPORT-PAGES-003 | Each page of a Notion export becomes a new page, and a sub-page becomes its own page linked by its path                                                                       | ✅     |
| CLI-IMPORT-PAGES-004 | A migrated page whose name the config already holds is refused and the existing page is never touched                                                                         | ✅     |
| CLI-IMPORT-PAGES-005 | A foreign binding is never translated: its node arrives unbound and the expression is listed verbatim                                                                         | ✅     |
| CLI-IMPORT-PAGES-006 | A component the mapping table does not hold is reported where it sat, and nothing is drawn for it                                                                             | ✅     |
| CLI-IMPORT-PAGES-007 | A layout value off the spacing scale is reported with the nearest step and never written                                                                                      | ✅     |
| CLI-IMPORT-PAGES-008 | A migration creates no template and no library block                                                                                                                          | ✅     |
| CLI-IMPORT-PAGES-009 | A Webflow form becomes an extracted form, and the page holds a form node naming it                                                                                            | ✅     |
| CLI-IMPORT-PAGES-010 | A page whose form reference resolves to no emitted form is refused, and nothing is written                                                                                    | ✅     |
| CLI-IMPORT-PAGES-011 | A Retool JSON app export is refused: only the ToolScript ZIP is read                                                                                                          | ✅     |
| CLI-IMPORT-PAGES-012 | A Retool export from before ToolScript is refused, naming the version the import reads                                                                                        | ✅     |
| CLI-IMPORT-PAGES-013 | A Retool export of a version the pinned facts do not describe is refused, naming the facts it was checked against                                                             | ✅     |
| CLI-IMPORT-PAGES-014 | The whole migrated app is decoded before any file is written, and a failing decode writes nothing                                                                             | ✅     |
| CLI-IMPORT-PAGES-015 | A dry run writes nothing, prints the pages section, and prints it the same way twice                                                                                          | ✅     |
| CLI-IMPORT-PAGES-016 | A Webflow site’s variables are left to the CSS token import, which reads its stylesheet                                                                                       | ✅     |
| CLI-IMPORT-PAGES-017 | Airtable Interfaces is refused as a page source, with the reason it is deferred                                                                                               | ✅     |
| CLI-IMPORT-PAGES-018 | A Webflow CMS collection CSV imports as a table and never reaches the page converter                                                                                          | ✅     |
| CLI-IMPORT-PAGES-019 | A real Retool JSON app export is refused for the right reason, naming the ToolScript ZIP Retool Cloud exports                                                                 | ✅     |
| CLI-IMPORT-PAGES-020 | The page of a Webflow site export becomes a new page with fresh keys, its scripts never carried                                                                               | ✅     |
| CLI-IMPORT-PAGES-021 | A gap of the Webflow site that sits on no spacing step is reported, and one that does is written                                                                              | ✅     |
| CLI-IMPORT-PAGES-022 | A Webflow site whose stylesheet declares no Variables names no token stylesheet                                                                                               | ✅     |
| CLI-IMPORT-PAGES-023 | Each screen of a real Retool ToolScript app becomes a new page, its components mapped and the rest reported                                                                   | ✅     |
| CLI-IMPORT-PAGES-024 | The expressions of a real Retool app are listed verbatim and none reaches the config                                                                                          | ✅     |
| CLI-IMPORT-PAGES-025 | A real Retool screen’s grid positions order its nodes and align them, and its row heights are never carried                                                                   | ✅     |
| CLI-IMPORT-PAGES-026 | The pages of a Notion Markdown & CSV export are written, and its databases and linked views are named, never written as pages                                                 | ✅     |
| CLI-IMPORT-PAGES-027 | Foreign text in a Notion page that reads like a page token is printed as written and reported, never resolved                                                                 | ✅     |
| CLI-IMPORT-PAGES-028 | Foreign text in a Webflow page that reads like a page token is written escaped and reported, its image text included                                                          | ✅     |
| CLI-IMPORT-PAGES-029 | Literal text of a Retool app that reads like a page token is written escaped and reported, apart from its expressions                                                         | ✅     |
| CLI-IMPORT-PAGES-030 | A Webflow page's images are read from its place in the export: a file of the export is written from the root, an outside path and a data: URL are reported, and a URL is kept | ✅     |

### Foreign text is never a binding

A page written in another tool can hold text that reads like a Sovrium token: an author documenting a template writes `$currentUser.email`, a price sheet says `$app.name`. Copied as it is, that text would resolve on the migrated page, and so read the visitor's account, a query parameter or a record. So every run of foreign text that starts with `$` and a letter or `_` is written in the page grammar's escaped form and prints exactly as the author wrote it. Each one is listed in the report's `literalTokens`, with the page and node it sat on, for every source (`-027` to `-029`). A `$` that starts no name (`$5`, `5$`) is left alone.

### Real samples and hand-made exports

`-003`, `-015`, `-018` and `-020` to `-026` read the pinned samples: a Webflow code export, CMS CSV and Variables stylesheet, and a Notion HTML export and Markdown & CSV export, all written for this repository in the shape each tool exports, and the real exports of a Retool ToolScript app and a Retool JSON export. The other criteria use small hand-made exports for what no pinned sample carries (a Webflow form, a Webflow page in a folder drawing four kinds of image, a page whose name the config already holds, a Retool key-value list fed by a binding, a pre-ToolScript export), written in the grammar the real samples show.

### Regression Tests

| Spec ID                     | Workflow                                                                                    | Status |
| --------------------------- | ------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-PAGES-REGRESSION | A developer is told which page exports the import refuses or defers, and nothing is written | ✅     |

### Implementation References

- **Converter**: `planMigratedPages(snapshot)`, provided through the `MigratedPages` port, returns `{ pages, report, forms }`. It reads the snapshot's `raw/` bytes and nothing else, and never calls the round-trip merge.
- **Mapping tables**: one per source under `src/domain/models/app/design/adapters/pages/migrate/`, each held to the real component union by its unit test.
- **Layout scale**: the round trip's own reading of `design.spacing` (`src/domain/models/app/pages/merge/layout-service.ts`), plus a grid's equal-column count, up to 12.
- **Forms**: each `ExtractedForm` (the page-form contract) is handed to the forms mapper, which writes the `forms[]` entry; the page's `form` node names it in `formRef`.
- **Report**: `migratedPagesReportSchema`, which the shared report envelope's `pages` key narrows to.
- **Exports**: hand-made in `specs/cli/import/_page-exports.ts` beside the samples pinned under each source's `export-sample/`.

---

## Coverage Summary

| User Story          | Title                                                | Spec Count        | Status   |
| ------------------- | ---------------------------------------------------- | ----------------- | -------- |
| US-CLI-IMPORT-PAGES | Bring the Pages of the Tool I Am Leaving Into My App | 30 + 1 regression | Complete |
