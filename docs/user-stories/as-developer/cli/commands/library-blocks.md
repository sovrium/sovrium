# Library Application Blocks

> **Feature Area**: CLI - Library
> **Schema**: `src/library/block/`
> **E2E Specs**: `specs/cli/commands/library-blocks.spec.ts`
> **Status**: `[~]` Partial — every criterion holds but 015 (`settings-notifications`) and 020 (`record-timeline`), whose blocks wait on a data source the engine does not hold, and 045

---

## Overview

Twenty-one application blocks — seven auth pages, three dashboards, five settings pages, six record-page parts — and three data-grid blocks on the shadcn/ui data table anatomy: `data-table`, `row-actions` and `record-sheet`. Each installs with `sovrium library add block/<slug>` and its parameters, validates, and renders its key regions once a page places it.

Two of them wait on a data source the engine does not hold, and ship no entry: `settings-notifications` (015) needs a per-user notification preferences store, and `record-timeline` (020) needs a record history source (DEC-296). A block that saved nowhere, or read a history nobody records, would be a false promise, so `library add` answers "unknown entry" for both.

`record-history` (024) reads the record's history the engine already records — who created, edited, deleted or restored the record, and when — as one sentence per change, the twenty latest, newest first. It is not `record-timeline`: that one spells out every field's before and after, and waits on that change log. The sign-in block draws "Forgot password?" only when the app has a page that asks for a reset link (023), so the link never leads to a page that is not there.

`data-table` (027) replaces `table-with-actions` and `table-with-filters`: one grid with its own toolbar (search, filters, export), columns that read by field type, selection with a bulk delete, and a page-size choice. `row-actions` (028) draws the actions of each row as a `…` menu (`rowActions.display: menu`): a plain action, a submenu of choices, and a destructive action behind a dialog. `record-sheet` (022) replaces `drawer-record`. None of the three has a shadcn/ui block counterpart, so each declares `shadcnBlock: null`.

---

## US-CLI-COMMANDS-LIBRARY-BLOCKS: Library Application Blocks

**As a** developer assembling a back office,
**I want to** have ready-made blocks for sign-in, dashboards, settings and record pages that install into my config and render,
**so that** the pages every business app needs start from a tested, accessible composition instead of a blank page.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                                                   | Status |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LIBRARY-BLOCKS-001 | Install auth-sign-in and draw the sign-in form with only the strategies the app offers                                                                                                                                                                                                                                      | ✅     |
| CLI-LIBRARY-BLOCKS-002 | Install auth-sso and route a work email to the provider owning its domain                                                                                                                                                                                                                                                   | ✅     |
| CLI-LIBRARY-BLOCKS-003 | Install auth-sign-up and draw the closed variant when the app closed sign-up                                                                                                                                                                                                                                                | ✅     |
| CLI-LIBRARY-BLOCKS-004 | Install auth-magic-link in an app that can send emails, and replace the form with the sent state after a request                                                                                                                                                                                                            | ✅     |
| CLI-LIBRARY-BLOCKS-005 | Install auth-password-reset with its request and choose-a-new-password pages                                                                                                                                                                                                                                                | ✅     |
| CLI-LIBRARY-BLOCKS-006 | Install auth-two-factor and draw the code entry with the recovery-code swap                                                                                                                                                                                                                                                 | ✅     |
| CLI-LIBRARY-BLOCKS-007 | Install auth-invitation-accept and say a link that matches no invitation is not valid                                                                                                                                                                                                                                       | ✅     |
| CLI-LIBRARY-BLOCKS-008 | Install dashboard-overview and draw the period selector, four KPIs, the chart, the activity and the latest orders as a read-only grid                                                                                                                                                                                       | ✅     |
| CLI-LIBRARY-BLOCKS-009 | Install dashboard-metrics and draw three KPIs with sparklines, a bar breakdown and a share donut                                                                                                                                                                                                                            | ✅     |
| CLI-LIBRARY-BLOCKS-010 | Install dashboard-worklist and draw one tab per view, the KPI strip, the grid and the New button                                                                                                                                                                                                                            | ✅     |
| CLI-LIBRARY-BLOCKS-011 | Install settings-account and draw the profile groups and a delete dialog needing the typed email                                                                                                                                                                                                                            | ✅     |
| CLI-LIBRARY-BLOCKS-012 | Install settings-security and draw passkeys, two-step and signed-in devices                                                                                                                                                                                                                                                 | ✅     |
| CLI-LIBRARY-BLOCKS-013 | Install settings-api-keys and create a key revealed once                                                                                                                                                                                                                                                                    | ✅     |
| CLI-LIBRARY-BLOCKS-014 | Install settings-team and draw the members with their roles and the invite dialog                                                                                                                                                                                                                                           | ✅     |
| CLI-LIBRARY-BLOCKS-015 | Install settings-notifications and draw the event-by-channel switches with security events locked                                                                                                                                                                                                                           | ⏳     |
| CLI-LIBRARY-BLOCKS-016 | Install record-header and draw the trail, the record title, its status, three facts and the actions                                                                                                                                                                                                                         | ✅     |
| CLI-LIBRARY-BLOCKS-017 | Install record-meta-sidebar and draw the record facts by type, with                                                                                                                                                                                                                                                         | ✅     |
| CLI-LIBRARY-BLOCKS-018 | Install record-related-list and add a child already linked to the record                                                                                                                                                                                                                                                    | ✅     |
| CLI-LIBRARY-BLOCKS-019 | Install record-comments and draw the composer bound to the record, newest first, the thread its only frame                                                                                                                                                                                                                  | ✅     |
| CLI-LIBRARY-BLOCKS-020 | Install record-timeline and read the record’s changes as sentences                                                                                                                                                                                                                                                          | ⏳     |
| CLI-LIBRARY-BLOCKS-021 | Install record-edit-sections and save the record from the sticky bar with its change count                                                                                                                                                                                                                                  | ✅     |
| CLI-LIBRARY-BLOCKS-022 | Install record-sheet with previous, next, the full-page link and the first related rows                                                                                                                                                                                                                                     | ✅     |
| CLI-LIBRARY-BLOCKS-023 | Install auth-sign-in and offer "Forgot password?" only when the app has a page asking for a reset link                                                                                                                                                                                                                      | ✅     |
| CLI-LIBRARY-BLOCKS-024 | Install record-history and read the record’s twenty latest changes newest first, one sentence each naming who and when, or its empty message when none is recorded                                                                                                                                                          | ✅     |
| CLI-LIBRARY-BLOCKS-025 | Install auth-password-reset with its app mark set, and its required set-new-password screen takes the same mark, the install naming the default it used for the rest                                                                                                                                                        | ✅     |
| CLI-LIBRARY-BLOCKS-026 | Install the auth blocks into an app that sets `auth.loginPage`, and every link back to sign-in points at that page                                                                                                                                                                                                          | ✅     |
| CLI-LIBRARY-BLOCKS-027 | Install data-table with a search box, labelled columns read by field type, and a bulk delete that names its count                                                                                                                                                                                                           | ✅     |
| CLI-LIBRARY-BLOCKS-028 | Install row-actions as one menu per row, leaving out an action its row does not allow and asking before the delete                                                                                                                                                                                                          | ✅     |
| CLI-LIBRARY-BLOCKS-029 | Install data-table, row-actions and record-sheet with column labels taken from parameters, a column left to its default reading as its field, never a bracketed placeholder                                                                                                                                                 | ✅     |
| CLI-LIBRARY-BLOCKS-030 | Write fragments that Prettier, at its default options, leaves unchanged, in a YAML project and in a TypeScript one                                                                                                                                                                                                          | ✅     |
| CLI-LIBRARY-BLOCKS-031 | Install data-table-toolbar for a table and a channel, draw its controls, and its search box narrow the grid subscribed to that channel                                                                                                                                                                                      | ✅     |
| CLI-LIBRARY-BLOCKS-032 | Install data-table-toolbar and narrow every data component on its channel, a board beside the grid included                                                                                                                                                                                                                 | ✅     |
| CLI-LIBRARY-BLOCKS-033 | Offer the declared options of the facet field in the block facet, and keep only the records holding the one picked                                                                                                                                                                                                          | ✅     |
| CLI-LIBRARY-BLOCKS-034 | Install content-prose and set its article as one Typeset container, its body and section heading on the Typeset scale and rhythm                                                                                                                                                                                            | ✅     |
| CLI-LIBRARY-BLOCKS-035 | Install data-table-toolbar told to hold Export CSV back until the table holds a record: an empty table draws Import CSV and New without Export CSV, and Export CSV appears, and downloads the table, once a record exists                                                                                                   | ✅     |
| CLI-LIBRARY-BLOCKS-036 | Install pinned-messages, and a message the moderator pins shows in the pinned list above the conversation for every member                                                                                                                                                                                                  | ✅     |
| CLI-LIBRARY-BLOCKS-037 | Install pinned-messages and offer pinning to the moderator only, the records API refusing a member who pins anyway with a 404                                                                                                                                                                                               | ✅     |
| CLI-LIBRARY-BLOCKS-038 | Install pinned-messages, and a message the moderator unpins leaves the pinned list                                                                                                                                                                                                                                          | ✅     |
| CLI-LIBRARY-BLOCKS-039 | Install settings-account and offer a signed-in reader "Download my data" in its own group above "Delete account", saving the account export of that reader alone, and offer a signed-out visitor no download                                                                                                                | ✅     |
| CLI-LIBRARY-BLOCKS-040 | The composed toolbar's New button is not drawn for a reader the bound table's `create` permission refuses, and is drawn for one it admits, with no block parameter saying so                                                                                                                                                | ✅     |
| CLI-LIBRARY-BLOCKS-041 | On a 390px screen, in an app whose density ladder draws 48px controls, data-table-toolbar keeps every one of its actions wholly on screen, wrapping them under the search box rather than past the edge, and the page does not scroll sideways                                                                              | ✅     |
| CLI-LIBRARY-BLOCKS-042 | Given `moreLabel`, data-table-toolbar gathers Export CSV and Import CSV into one menu named by it, each item still downloading the table or opening its import; left empty, the two stay buttons                                                                                                                            | ✅     |
| CLI-LIBRARY-BLOCKS-043 | Given `showMenuLabel`, console-shell draws its phone menu button's word, « Menu », beside its icon, and the button still opens the navigation; left unset, the button is the icon alone, still named Menu                                                                                                                   | ✅     |
| CLI-LIBRARY-BLOCKS-044 | Gathered under `moreLabel`, Export CSV and Import CSV keep the holds their buttons keep: with `hideExportWhenEmpty`, Export CSV is left out of the menu while the table holds no record; while the grid's read fails, the items stay in place but cannot be chosen; and a menu left with nothing to offer draws no « More » | ✅     |
| CLI-LIBRARY-BLOCKS-045 | Install data-table-toolbar with `facetField` left empty, and the install asks for no facet field, writes the toolbar without its facet control, and the result validates; an empty `table` is still refused, naming the parameter                                                                                           | [ ]    |
| CLI-LIBRARY-BLOCKS-046 | With no type scale declared, record-header draws its page heading at 20px below the `md` breakpoint and 24px from it, the page heading of the operator console; record-edit-sections, settings-account and the dashboard blocks draw theirs the same way                                                                    | ✅     |

### Download my data in the account settings (CLI-LIBRARY-BLOCKS-039)

A member manages their own account inside the app, never in the operator console, so the `settings-account` block offers the account export the app serves (`GET /api/account/export`) beside the name, email, password and delete rows: a "Download my data" group of its own, placed above "Delete account", whose button saves the file the export answers. The export holds the caller's data only, since it reads the user from the session. The group is shown to a signed-in reader alone. The button is the `fetch` action in its `download` mode, the one the operator console's own privacy page uses.

### Sign-in links and required blocks (CLI-LIBRARY-BLOCKS-025 / -026)

Per [DEC-523](../../../decisions.md), a requirement takes each `--set` value it declares under the same name and type, the install names the value and source of each of its parameters, and every auth parameter whose default is the sign-in page follows `auth.loginPage`.

### Real column labels and formatted output (CLI-LIBRARY-BLOCKS-029 / -030)

Two rules bind the console-grid blocks and `library add` itself:

- **Column labels are parameters.** On `data-table`, `row-actions` and `record-sheet`, each column takes a label parameter named after the field parameter it labels: `referenceLabel`, `clientLabel`, `statusLabel`, `amountLabel` and `dateLabel` on `data-table`; `titleLabel`, `statusLabel` and `priorityLabel` on `row-actions` (the row menu's priority item follows `priorityLabel`); `titleLabel` and `statusLabel` on `record-sheet`. A label left empty reads as the bound field's name in words, so `--set amountField=budget` heads the column "Budget" and `due_date` reads "Due date". `record-sheet`'s `childLabel` follows the same rule: its default is empty, and the related rows are headed with the child table's name in words. The headline (`[Invoices]`, `[Tasks]`, `[Projects]`) is a parameter too. `-029` reads the fragment for a bracketed label and the drawn headers for the relabelled column; `-027`'s grid, installed with `referenceField=title` and `amountField=budget`, therefore heads its columns "Title" and "Budget".
- **Output Prettier leaves alone.** `library add` writes fragments Prettier leaves unchanged, and `-030` checks a YAML project and a TypeScript one with Prettier's own `check` at its default options, since an operator's project usually carries no Prettier configuration.

### The composed toolbar (CLI-LIBRARY-BLOCKS-031 / -032 / -033)

A grid's own `toolbar` is deprecated: its controls move onto the page and reach the data through the shared-filter channel. `block/data-table-toolbar` is the ready-made row of those controls — shadcn/ui's "tasks" toolbar in one row — placed above a grid (and anything else) on the page. It has no shadcn/ui block counterpart (`shadcnBlock: null`). One container, named by `toolbarLabel` for a screen reader, holds:

- a `search-input` publishing `{ bindTo: <channel>, param: q }`, named by `searchLabel`, showing `searchPlaceholder` while empty;
- a multiple `select` facet over `facetField`, its options read from the field with `optionsFrom: { table: <table>, field: <facetField> }`, publishing `{ bindTo: <channel>, field: <facetField>, operator: in }`, labelled by `facetLabel` (empty reads as the field name in words: `status` reads "Status");
- a `filter-bar` on the channel, offering the table's fields with `fieldsFrom: { table: <table> }`;
- right-aligned on the same row: Export CSV (`fetch`, `mode: download`, the table's `export?format=csv` route, saved as `<table>.csv`), Import CSV (`action: openImport` on the table), and New (`action: openSheet` on the `newSheet` sheet). New is drawn only when `newSheet` names a sheet of the page; its words are `newLabel`, else "New" and the table's record (`projects` reads "New project").

On a phone the row wraps, the search box taking the full width.

| Parameter             | What it sets                                                                          | Default           |
| --------------------- | ------------------------------------------------------------------------------------- | ----------------- |
| `table`               | The table the controls filter, export and import                                      | `invoices`        |
| `channel`             | The shared-filter channel the controls publish on                                     | `invoices-filter` |
| `facetField`          | A status, single-select or multi-select field offered as a facet                      | `status`          |
| `facetLabel`          | The facet's label                                                                     | empty             |
| `newSheet`            | The id of the sheet the New button opens; empty omits the button                      | empty             |
| `newLabel`            | The New button's words                                                                | empty             |
| `searchPlaceholder`   | What the empty search box says                                                        | `Search…`         |
| `searchLabel`         | The search box's name for a screen reader                                             | `Search`          |
| `toolbarLabel`        | The toolbar's name for a screen reader                                                | `Table controls`  |
| `exportLabel`         | The export button's words                                                             | `Export CSV`      |
| `importLabel`         | The import button's words                                                             | `Import CSV`      |
| `hideExportWhenEmpty` | Any value holds Export CSV back until the table holds a record; empty draws it always | empty             |

The block holds no grid: the page places the grid, and any other data component, with `dataSource.bindTo: <channel>` and `sharedFilter: {}`. That is the point — one row of controls narrows the grid and a board beside it alike (`-032`), which a toolbar inside the grid never could. `library add` refuses until the config declares the table and the facet field; a `facetField` left empty asks for no field and installs the toolbar without its facet, as the block itself draws none (`-045`, [DEC-1495](../../../decisions.md)). A `table` given as a `$param.*` token is refused: an install is made for one table the config declares. What a reader types or picks narrows the page for that visit only.

`-031` installs the block with `newSheet=project-sheet` on a page holding that sheet, finds every control inside the block's own named group — so the grid's buttons cannot answer for it — and searches. `-033` covers the facet: it opens it, reads the three statuses the field declares in their declared order, picks one and keeps the matching record.

### Export only what exists (CLI-LIBRARY-BLOCKS-035)

A download of nothing is a control with no outcome. Set `hideExportWhenEmpty` (any value, `true` by convention) and the block draws Export CSV inside a one-row read of the bound table instead of beside it: the button exists when a record does, and a read that fails leaves it out without taking the page down. Left empty — the default — Export CSV is drawn on an empty table too, so an installed toolbar changes only when it is installed again with the parameter. The operator console's records toolbar installs the block with it (`ADMIN-DASHBOARD-TABLES-DATA-TOOLBAR-003`). `-035` installs the block with the parameter over an empty projects table, finds Import CSV and New with no Export CSV, creates a project and finds Export CSV downloading `projects.csv`.

### The article block on Typeset (CLI-LIBRARY-BLOCKS-034)

Per [DEC-644](../../../decisions.md), `block/content-prose` sets its article with shadcn/ui's Typeset, the stylesheet the markdown reading layouts use: the article carries `typeset` and is a flow of blocks instead of a flex column with a fixed gap, so its body paragraphs, section heading and caption take Typeset's scale and rhythm (each block 1.25em below the one before, a section heading 1.25 times the text). The eyebrow, the title, the standfirst and the pull quote keep their display classes, which win over Typeset by construction: the pull quote is a display element like the title, so it keeps its own size rather than taking Typeset's blockquote size. `-034` installs the block under a real title and reads the article's class, its display, and the body paragraph's and heading's computed sizes and margins as ratios of the text size. A fragment already installed into a project keeps the composition it was installed with until it is installed again.

### Pinned messages above a conversation (CLI-LIBRARY-BLOCKS-036 / -037 / -038)

Pinning is not a feature of its own: it is a checkbox field on the messages table, an update a moderator's button sends, and a filtered list. `block/pinned-messages` installs that composition — a section named "Pinned" listing the records whose `pinnedField` is set, above a `message-scroller` bound to the same table whose every turn carries a Pin and an Unpin button drawn only for `moderatorRole`. It is a block rather than a recipe because what it installs is page components; a recipe installs an automation. It has no shadcn/ui block counterpart (`shadcnBlock: null`).

The buttons are only half of the rule: the table's `update` permission must name the moderator role alone, so a member who sends the update anyway is refused by the records API with a 404, as any write the caller may not make is (`-037`). `library add` refuses until the config declares the table with its text and checkbox fields; the author field is read from the `user` field `authorField` names.

| Parameter        | What it sets                                                 | Default      |
| ---------------- | ------------------------------------------------------------ | ------------ |
| `table`          | The table holding the messages                               | `messages`   |
| `bodyField`      | The text field holding what was said                         | `body`       |
| `authorField`    | The user field holding who said it                           | `author`     |
| `dayField`       | The date-time field the conversation is ordered and split by | `created_at` |
| `pinnedField`    | The checkbox field a moderator sets to pin                   | `pinned`     |
| `moderatorRole`  | The role allowed to pin and unpin                            | `admin`      |
| `pinnedHeadline` | The heading of the pinned list                               | `Pinned`     |
| `height`         | The height of the conversation frame, as a CSS length        | `60vh`       |

### Implementation References

- **Schema**: `src/library/block/`
- **E2E Spec**: `specs/cli/commands/library-blocks.spec.ts`

## Regression Tests

| Spec ID                           | Workflow                                                                                                         | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| `CLI-LIBRARY-BLOCKS-REGRESSION`   | A developer assembles a back office from the application blocks, and every block installs, validates and renders | `[ ]`  |
| `CLI-LIBRARY-BLOCKS-REGRESSION-2` | A developer installs the composed toolbar above a grid and a board, and one search narrows both                  | `[ ]`  |

---

## Coverage Summary

| User Story                     | Title                      | Spec Count         | Status  |
| ------------------------------ | -------------------------- | ------------------ | ------- |
| US-CLI-COMMANDS-LIBRARY-BLOCKS | Library Application Blocks | 46 + 2 regressions | Partial |
