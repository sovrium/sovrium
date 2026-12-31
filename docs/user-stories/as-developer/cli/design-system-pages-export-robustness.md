# The page export holds up to any seed and any config, and plays as the app does

> **Feature Area**: CLI — `sovrium design-system --format bundle --pages` stays light and faithful whatever a seed folder or a config holds, and its Prototype board plays what the app does
> **Schema**: `src/domain/models/api/admin/design-system/page-node-map.ts` (the node map), `src/domain/models/api/admin/design-system/page-import-report.ts` (the import report a round trip reads)
> **E2E Specs**: `specs/cli/design-system-pages-export-robustness.spec.ts`
> **Decision**: DEC-816 (seed folders, states, prototypes and the canvas layout), DEC-848 (the Prototype board played as a role, and unique ids across its views), DEC-860 (a routed page drawn at an address its seed or its content folder has), DEC-861 (the Prototype board played in a language, its `language` Tweak), DEC-862 (a sign-in form played as the board's role), DEC-933 (drawn as a chosen seeded account, `--as <email>`), DEC-934 (a record a row rule hides from that account is left out, named); follows `US-CLI-DESIGN-SYSTEM-PAGES-EXPORT`

---

## Overview

`US-CLI-DESIGN-SYSTEM-PAGES-EXPORT` draws an app's pages from a seed folder (`--seed`), clickable (`--prototype`) and over one in-memory store (`--prototype=app`). This story pins that the drawing holds whatever a real seed folder or config contains.

### A large table is drawn from its first rows

A seed folder written for a demo can hold thousands of rows in one table, for a canvas nobody scrolls past the first screens of.

The export draws at most **300 rows per seeded table**. The drawn tables show the first 300 rows of the file, in the file's order, and the Prototype board's store starts from the same 300, so a search in Play finds exactly the rows the boards show. The output names each table it cut, with its row count and the cap, in a `Note:` line, and two exports of the same folder stay byte-identical. A table under the cap is drawn whole and named nowhere (`-001`).

### A text that looks like a template hole is drawn as written

The Claude Design canvas reads `{{ name }}` in a board's markup as a hole to fill. A seed file writes such a text with its escape (`'\Acme {{beta}}'` stores `Acme {{beta}}`), and a config text holds it as is. Both are drawn escaped, so the canvas shows the text exactly as written, and reading the canvas back reports no change (`-002`).

### A list file that cannot be read is refused like any other

The `auth/` and `system/` list files of a seed folder are read for the boards that draw accounts and system sources. A list file that cannot be read (its permissions forbid it) stops the export with the same refusal a malformed file gets: it exits 1, names the file, and says nothing was written, rather than failing with a raw error (`-003`).

### The Prototype board plays a role as the app treats it

The Prototype board is played as a role, its `role` Tweak. Played as a role, the board draws and refuses what the app draws and refuses for it: a creation or an update the table's `create` or `update` rule refuses is never written, a table its `read` rule refuses draws no row, a row its row-level `read` rule hides is not listed, and a field its field `read` rule refuses is not drawn. An admin plays everything (`-004`).

### Two views drawing the same field keep their own controls

The Prototype board holds every page as a view, so two forms can write the same field. Every id on the board is unique, every `for` and `aria-*` reference points inside its own view, and a label and a validation message reach the control of the view they are on (`-005`).

### A routed page is drawn where its records or its files are

A record page is drawn at a sample address, the id `1` unless the seed says otherwise. A page routed by a `slugField` names its record by that field, and a page drawn from a `contentDir` names it by a file's slug. The first is drawn at the first seeded record's slug, and a page drawn from a content folder at the slug of the folder's first file. A page with nothing to be drawn at, a filter keeping no seeded record or a folder holding no file, is skipped and named in the output, as a redirecting page is, and every other page is written. On the Prototype board a link to a post by its slug opens that post (`-006`, `-007`).

### The Prototype board plays the app's own links, in every language

A link written with a supported language segment (`/en/about`), the address the router serves, names the page it leads to and opens that page's view on the Prototype board, as the same link without the segment does (`-008`). The board is played in a language, its `language` Tweak beside its `role` Tweak, offering every supported language with the default one first; played in French every view reads its French copy, and a link carrying another language's segment opens its view in that language (`-014`).

### What a viewer presses on the Prototype board does what the app does

- A sign-in form validates its declared fields, then signs in as the role the board is played as and opens that role's landing page, through the role-landing page the export skips; the typed password is kept nowhere on the board (`-009`).
- A tab shows its own panel and hides the others; a navigation menu trigger opens its links, and they open their views (`-010`).
- A select field is an operable control, and the option chosen is what the form validates and writes (`-011`).
- A success page written in translation keys shows its title and its message in the board's language, once, however often its view is shown again (`-012`).
- A button starting an automation stays enabled, shows its pending label, then its success toast or the page its success opens, without running anything, and the export names that automation as not simulated (`-013`).

### A record view draws its record as the page's board draws it

A record page's view is drawn once with its record's fields as placeholders, filled with the record a link opens it at. Its links, its state and its values follow that record. A link naming the view's own route parameter (`/tasks/$param.id?tab=history`) keeps the record (`-015`); the address's query is part of the view's state, so a part shown on `?tab=history` replaces the part shown on the default tab (`-016`); a date field is drawn as the static board of that record draws it (`-017`); a checkbox field reads Yes or No from the record (`-018`); and a part's record visibility is applied to the record the view is opened at (`-019`).

### Forms and grids change and show the store as the app would

A create form adds its row, and a record's edit form, drawn with each field's own control (a select for a single-select field), changes the row, and every view then reads the change (`-020`). A grid's seeded cells are drawn with their column's `format`, on the page's board and on the Prototype board, a column without one using its field type's default (`-021`).

### A record's values read on every board as the served page prints them

A value a record view prints is written the way the served page writes it, on the page's own board and on the Prototype board: a formula declaring `format: currency` as money, a rollup summing a currency field in that field's currency, a `duration` in its declared clock form (`h:mm:ss`), and the record's `createdAt` and `updatedAt` as the page's date and time. A seeded row was created at its `created_at` when the seed file sets one, else at the export's clock (`--now`), as `sovrium seed` stamps it under a pinned development clock, and was never changed since, so its changed instant reads its created one. The export computes no formula and no rollup: it draws the value the seed record holds (`-022`).

### Drawn as the account you choose

With `--seed`, every page is drawn as the seed folder's first admin, who
passes every row rule: a customer's console then draws as the operator, a
per-account list draws empty and the customer's own rows sit under "Shared
with you". `--as <email>` draws every board as that seeded account instead:
its name fills `$currentUser`, its role picks the branches and the gates, and
its rows are the ones an owner filter keeps. The canvas imported back
unedited changes nothing, since the import draws as the same account. An
`--as` naming no seeded account, or given without `--seed`, is refused by
name and writes nothing (`-023`, DEC-933).

A record page drawn as that account gets a board for each seeded record the
account may read. A record its row rule hides is left out, and one `Note:` line
names the page, the table, the account and how many records were left out
(`-024`, DEC-934).

Drawn as that account, every grid, list and board reads the seed as the app
would serve it to that account, not only through the grid's own filter: a row
its row rule hides is not drawn, a relationship never names a row it cannot
read, and a field its role cannot read is not drawn. The Prototype board's
store starts from that same view and is played as that account's role only
(`-025`, DEC-934).

Nothing drawn for that account is ever redrawn as another reader. A Prototype record view the account's rules refuse keeps the page's own board as its view, named in a `Note:` line.
A `role=<role>` state board would draw another account over this account's
rows, so with `--as` it is refused, naming both flags, and nothing is written
(`-026`, DEC-934).

### A page closed to a custom role is drawn, never stopping the export

A page rule honours admin-equivalence as the rest of the engine does, so a page closed to the app's admin-equivalent custom role (its highest, at level 80 or above) is drawn like any open page (`-027`). A page closed to a custom role below that level is drawn as the sample person in that role, and the export goes on (`-028`).

### A record page is drawn at the address its route names

A `single` page whose route parameter names a field of its table (`/guides/:slug` on a table with a `slug` field) is served by the router at that field's value. Each record board is drawn at the address the router serves for its row, the parameter filled with that row's value of the field. A row with no value there has no address, so it gets no board, and one `Note:` line names the page, the field and how many rows were left out. A parameter that names no field (`/tasks/:id`, `/shelves/:shelf`) is drawn at the record id, as the router reads it. The canvas imported back unedited changes nothing (`-029`).

### A page that answers the account no page is skipped, not fatal

A page can answer the account it is drawn as no page for a reason in the data rather than in its `access` rule: a `single` page bound to the reader's own row, drawn as an account that has none. Such a page is skipped: one `Note:` line names the page and the account and says how to draw it (`--as <email> --page <name>`), and the other pages are drawn and written. A page named with `--page` that answers no page stops the export, since naming it is asking for it; so does a render that fails for another reason; and when no selected page answers, the export is refused and writes nothing. Drawing different pages as different accounts in one run is not offered: export once per account into separate folders, and the import merges only the pages a bundle draws (`-030`, DEC-1658).

### Inspiration

- **Airtable and Notion** load a large base page by page rather than at once; a drawing for a design tool needs even less, the first screens.
- **Storybook** fixtures stay small on purpose: a story is a specimen, not a dataset.
- **Figma and Framer prototypes** carry a variable or a mode for the language and the signed-in state, switched in the prototype's panel, rather than one frame per combination.

---

## US-CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS: Export Any Seed and Any Text Safely, and Play It as the App

**As a** developer exporting my pages from the seed folder my demo runs on,
**I want to** get boards that stay light however many rows a table holds, that show every text exactly as written, and a Prototype board that plays what my app does,
**so that** the designer opens a canvas that loads, nothing on it is a gap where my data was, and every flow of the app can be walked on it.

### Configuration

```yaml
# seed/vessels.yaml: 350 rows, more than the export draws
records:
  - key: v001
    fields:
      name: Coaster 001
  # ... 349 more
  - key: acme
    fields:
      name: '\Acme {{beta}}' # stored as Acme {{beta}}
```

```bash
sovrium design-system app.json --format bundle --pages --seed seed --prototype=app --output design-system
# Note: table vessels holds 350 seeded rows; the export draws the first 300.
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                                                                                                                                                | Status |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-001        | A seeded table of more than 300 rows is drawn and played from its first 300 rows, the output names the table and the cap in a Note line, two exports stay byte-identical, and a table under the cap is drawn whole and named nowhere                                                                     | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-002        | A seeded or config text holding {{ is drawn on the board exactly as written, never read by the canvas as a template hole, and the canvas imported back reports no change                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-003        | An account or system list file of the seed folder that cannot be read stops the export with its refusal naming the file and saying nothing was written, while the same folder readable exports                                                                                                           | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-004        | Played as a role the app refuses, the Prototype board writes no creation and no update for it and draws only the rows, fields and tables the role may read, while the harbour master plays                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-005        | Two views drawing a control for the same field leave every id on the Prototype board unique, every label and reference inside its own view, and a label and a message on its own view's control                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-006        | A page routed by a slug field is drawn and played at its first seeded record's slug, and one whose filter keeps no seeded record is skipped and named while every other page is written                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-007        | A page drawn from a content folder is drawn at its first file's slug, and one whose folder holds no file is skipped and named while every other page is written                                                                                                                                          | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-008        | A link written with a supported language segment names the page it leads to and opens that page's view on the Prototype board                                                                                                                                                                            | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-009        | A sign-in form on the Prototype board validates its fields, then signs in as the role the board is played as and opens that role's landing view, keeping no typed credential                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-010        | On the Prototype board a tab shows its own panel, and a navigation menu trigger opens its links, which open their views                                                                                                                                                                                  | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-011        | A select field of a form on the Prototype board is an operable control whose chosen option is what the form validates and writes                                                                                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-012        | A form whose success page is written in translation keys shows its title and message in the board's language, once, however often the view is shown again                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-013        | A button starting an automation stays enabled on the Prototype board, shows its pending label then its success toast or navigation without running anything, and the export names it as not simulated                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-014        | The Prototype board is played in any supported language, its language Tweak, and a link carrying another language segment opens its view in that language                                                                                                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-015        | A link of a record view naming its own route parameter keeps the record the view draws                                                                                                                                                                                                                   | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-016        | An address's query on the Prototype board is part of the view's state, so a part shown on one query value replaces the part shown on another                                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-017        | A record view on the Prototype board draws a date field as the static board of that record draws it                                                                                                                                                                                                      | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-018        | A record view on the Prototype board draws a checkbox field from the record it is opened at                                                                                                                                                                                                              | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-019        | A record view on the Prototype board applies a part's record visibility to the record it is opened at                                                                                                                                                                                                    | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-020        | On the Prototype board a create form adds its row and a record's edit form, drawn with its fields' own controls, changes the row, and every view reads the change                                                                                                                                        | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-021        | A grid's seeded cells are drawn with their column's format, on the page's board and on the Prototype board                                                                                                                                                                                               | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-022        | A record view draws a formula printed as money, a rollup of a currency field, a clock duration in its declared display format and the record's created and changed instants exactly as the served page prints them, on the page's board and on the Prototype board                                       | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-023        | With --as naming a seeded account’s email, every page is drawn as that seeded account, whose name fills $currentUser and whose rows an owner filter keeps, the canvas imported back unedited changes nothing, and an --as naming no seeded account or given without --seed is refused and writes nothing | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-024        | Drawn as a seeded account, a record page gets a board for each seeded record that account may read and none for a record its row rule hides, named in a Note line, and the export still succeeds                                                                                                         | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-025        | Drawn as a seeded account, a grid with no filter of its own lists only the rows that account’s row rule admits, a relationship never names a row it cannot read, a field its role cannot read is not drawn, and the Prototype board holds and plays only that account’s view                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-026        | Drawn as a seeded account, a Prototype record view that account’s rules refuse is never redrawn as another reader, so nothing only another role sees reaches the board, and a role state board, which would draw another account, is refused                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-027        | A page whose access names only the app's admin-equivalent custom role is drawn like any open page, and the export is written                                                                                                                                                                             | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-028        | A page whose access names only a custom role below the admin level is drawn as the sample person in that role, never stopping the export                                                                                                                                                                 | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-029        | A record page whose route parameter names a field of its table is drawn at each seeded record’s value of that field, a row with no value gets no board and is counted in a Note line, a parameter naming no field is still drawn at the record id, and the canvas imported back unedited changes nothing | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-030        | A page that answers the exporting account no page is skipped and named with how to draw it while the other pages are written, unless it was named with --page, and an export where no selected page answers is refused and writes nothing                                                                | ✅     |
| CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-REGRESSION | A developer exports a large seed folder holding template-looking text and finds every board light and every text as written                                                                                                                                                                              | ✅     |

### Implementation References

- **Row cap**: one constant, applied where a seed folder's table becomes rows (`drawnTableRowsOf` in `src/application/use-cases/design/page-seed.ts`) and where the Prototype board's store is built (`prototypeStoreOf` in `src/application/use-cases/design/page-app.ts`), so the two can never disagree. The `Note:` line rides the export's notices, beside the not-simulated form notice.
- **Template holes**: the escape belongs to the Claude Design board serialiser (`src/domain/models/app/design/adapters/pages/claude-design-canvas-export.ts` and the Prototype board in `claude-design-canvas-app.ts`), the same place the board script writes `{{` as `{{`. Text and attribute values only; the page drawings under `pages/` are not canvas files and keep the text as is.
- **Role rules (`-004`)**: the store's starting point (`prototypeStoreOf` in `src/application/use-cases/design/page-app.ts`) carries each table's `read` rule, its field `read` rules and its row-level `read` rule beside its create, update and delete rules; the store runtime (`STORE_RUNTIME` in `claude-design-canvas-app.ts`) consults them when it hands rows to a grid or a record view, and `store.may` guards `create` and `update` as it guards the row menu's delete (`claude-design-canvas-prototype-runtime.ts`, form submit and update buttons). An admin is not narrowed by a row rule. The seed stays whole in the store: the role is a Tweak, so the store must hold what every role may read.
- **Unique ids (`-005`)**: a view's drawing (`claude-design-canvas-draw.ts`) and the controls the runtime adds for a multi-step form (`'field-' + name` in `claude-design-canvas-prototype-runtime.ts`) scope their ids to the view; every lookup by id (`showError`'s message note included) is made inside the view. Page boards with one page need no scope (`CLI-DESIGN-SYSTEM-PAGES-EXPORT-049`).
- **Routed pages (`-006`, `-007`)**: where a routed page's sample address is chosen for the drawing (`src/application/use-cases/design/page-app.ts` and its seed reader `src/application/use-cases/design/page-seed.ts`, `sampleRouteValuesOf`): a `collection.slugField` page takes the first seeded record that passes its `collection.filter`, addressed by that field; a `contentDir` page takes the first file of its folder in the folder's order, addressed by its slug as `slugFrom` derives it. With none, the page joins the skipped pages and their `Note:` line, as a redirecting page does. The Prototype board's view for a slug page matches its record by the slug field rather than by `id` (`STORE_RUNTIME` in `claude-design-canvas-app.ts`).
- **Language (`-008`, `-014`)**: link resolution (`claude-design-canvas-links.ts`) strips a supported language segment before it matches a route, so the link carries `data-sovrium-page`; the Prototype board declares a `language` Tweak beside `role` (`prototypeBoardOf`), every view's translated texts travel per language, and the store's `navigate` reads a language segment off the address and switches the language before it matches the view.
- **Play (`-009` … `-013`)**: the prototype spec builder (`claude-design-canvas-prototype.ts`) includes an `action.type: auth` form, and its success resolves to the board role's `defaultLanding` (the role-landing page is skipped, its redirect known); the runtime (`claude-design-canvas-prototype-runtime.ts`) clears the typed password. It binds `[role=tab]` (`aria-controls`, the panel's `hidden`) and enables and opens a `navigation-menu-trigger`; draws a select field as an operable control; resolves a `successPage`'s `$t:` title and message at export in the board's language and keeps one success block per form; and enables an automation button, plays its `pendingLabel` then its `onSuccess` (toast or `navigate`), and lists the automation in the not-simulated notice.
- **Record views (`-015` … `-019`)**: the record view's template (`claude-design-canvas-app.ts`, `RECORD_VIEW_ID`) writes a placeholder for every `$record.*` and `$param.*` it reads whatever the field type; `renderRecord` formats each with the field's own formatter (the one the static boards use, `src/domain/models/app/tables/cell-value-format.ts`), applies `visibility.record` and `visibility.query` against the row and the route state, and `navigate` keeps the query in that state instead of returning on a `?`.
- **Forms and grids (`-020`, `-021`)**: the runtime binds a `form[data-action-type="crud"]` of a record view to `store.update` (and `create`/`remove`) with `store.recordId()`, then follows `data-on-success-redirect`; the view draws the form's controls from its island props. A grid's cells, drawn and built from the store (`build` in the runtime), go through the same formatter with the column's `format`.
- **Record text (`-022`)**: one domain builder of a field's text plan (`src/domain/models/app/tables/`), taking resolvers for the clock, an option field's labels and a field's currency, and called by both the renderer (`src/presentation/render/props/record-value-format.ts`) and the export (`src/application/use-cases/design/page-record-text.ts`), so a format one of them reads cannot be missed by the other. The export's seed rows carry `createdAt` and `updatedAt` from where they are read (`src/application/use-cases/design/page-seed-folder.ts`). See DEC-887.
- **Drawn as an account (`-023`, `-024`)**: `--as <email>` is read with the other drawing flags (`design-system/page-flags.ts`: `drawFlagsOf`, `FLAG_REFUSALS`, the account resolved against `PageSeed.accounts` once the folder is read) and becomes the default viewer (`recordPlansOf` in `src/application/use-cases/design/page-boards.ts`); a `role` state still switches to that role's first account. The record addresses (`recordAddressesOf`, `src/application/use-cases/design/page-records.ts`) keep only the seeded rows the viewer's row-level `read` rule admits, with the same rule judge the renderer applies, and the left-out count rides the export's `Note:` lines. The account is recorded with the other drawing inputs for the import (DEC-931).
- **Record addresses by field (`-029`)**: `recordRouteOf` in `src/application/use-cases/design/page-records.ts` keys a `single` source by `id`, or by the param's field when the page's table declares a field of that name (the router's own rule, documented in `src/domain/models/app/pages/pages-routing.docs.md`), and `recordAddressesOf` leaves out a row whose value is empty, counted in a `Note:` line beside `leftOutRecordsNoticeOf`. The Prototype board's record view matches it as it matches a slug page (`-006`).
- **Unanswered pages (`-030`)**: the refusal is raised in `drawPage` (`src/application/use-cases/design/page-draw.ts`, `pageDrawRefusal` when the renderer's answer is `undefined` or `null`). `drawPagesOf` turns that answer into a skipped page with a `Note:` line, as it does for a redirect (`redirectNoticeOf`, `src/application/use-cases/design/page-boards.ts`), unless the page is in `PageExportSelection.names` (`src/application/use-cases/design/pages.ts`). Any other refusal stops the export. When the skip leaves no selected page drawn, the export is refused naming those pages (`src/cli/commands/design-system/bundle.ts` formats the refusal).

---

## Coverage Summary

| User Story                                   | Title                                                       | Spec Count            | Status |
| -------------------------------------------- | ----------------------------------------------------------- | --------------------- | ------ |
| US-CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS | Export Any Seed and Any Text Safely, and Play It as the App | 30 + 1 regression     | ✅     |
| **Total**                                    |                                                             | **30 + 1 regression** |        |
