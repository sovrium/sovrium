# Retool facts for the Sovrium page import (migration source), docs snapshot 2026-10-19

Authored 2026-10-19. Retool's app formats carry no version of their own, so this folder is named
after the documentation snapshot it was read from. **Import only**: the CLI reads a file the user
exported from Retool and never calls a Retool API. Each row: `VERIFIED` (a pinned page states it),
`PARTIAL`, `DISPROVED` or `UNVERIFIED` (searched for, not established).

## Real exports pinned 2026-10-20

Two real classic-app exports from public GitHub repositories, each repository's `LICENSE` read and
pinned beside its sample, sources at a commit SHA in `manifest.json`. The ToolScript files are byte
for byte (`upstream-verbatim`); the JSON export has its account, page and app ids zeroed (`derived`):

| Folder | Format | Source and date | Licence |
| --- | --- | --- | --- |
| `export-sample/toolscript/` | **ToolScript ZIP**, members unpacked (17 entries, 13 files): a two-page inventory app | `BESSER-PEARL/BESSER-Migration-Hub` at `5ab832e7895c4031717ec081ca721094dfee29fd`, `evaluation_replication/examples/retool/example2/GUI.zip`, entries dated 2026-09-30 | MIT (`LICENSE-besser-migration-hub.txt`) |
| `export-sample/json/` | **JSON export**: one page with a container, text and button | `Orestistsira/cacao-knowledge-base` at `5b8f09a6f22fd2c7de1d3069f0803f776c4b44a3`, `frontend/Create Page.json`, `page.createdAt` 2024-09-12 | Apache-2.0 (`LICENSE-cacao-knowledge-base.txt`) |

Authenticity, how it was checked: the ToolScript members carry fields only Retool writes
(`metadata.json` `toolscriptVersion` 1.0.0, `version` 43.0.9, `pageUuid`, `appTemplate.version`
4.67.0; `uuid`s on screens, `resourceName` UUIDs, `retoolStorageFileId`), and the repository's README
files them as "the original platform exports" kept apart from its own generated output, which was
compared and differs. The ZIP was re-packed by that repository (root folder `GUI/`), so the
archive's own name and root are not Retool's. The JSON carries Retool's Transit-encoded `appState`
and a `MIGRATIONS_SUCCESS` change record. Read and NOT pinned: `weavy-labs/retool-weavy-components`
(MIT, Copyright Retool; its JSON exports embed a 100-person sample table with real-looking email
addresses), `civitai/civitai` (Apache-2.0; exports sanitised by their authors and describing
internal moderation tooling), and the many exports in unlicensed repositories.

## Which Retool apps this concerns

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| r0 | Retool has two app kinds: **classic apps** (drag-and-drop predefined components on a fixed 12-column grid, serialised as ToolScript) and **apps** (AI-first, React 19 source with shadcn/ui, Tailwind, TanStack Table, Recharts; no prescribed grid) | VERIFIED | https://docs.retool.com/build/apps/concepts/classic-app-comparison, "Authoring model" and "Architecture" |
| r0b | A new-style app is source code, not a component tree: it is not a layout import. Only classic apps are in scope | VERIFIED (by r0) | same page ("Result: Source code that you can review or extend" vs "A tree of configured Retool components") |

## a. App export

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| a1 | A classic app exports as a single JSON file or a Toolscript ZIP, from the IDE's App actions menu ("Export to JSON", "Export to Toolscript ZIP") or the Apps tab | VERIFIED | https://docs.retool.com/classic-apps/guides/app-management/import-export |
| a2 | The export contains queries, components and modules, and NO resources and no data from data sources | VERIFIED | same page |
| a3 | The JSON export's internal structure (component tree, types, positions, bindings) | VERIFIED (one sample, 2024-09) | `export-sample/json/Create Page.json`: `{ uuid, page: { id, data: { appState }, changesRecord, gitSha, checksum, createdAt, updatedAt, pageId, userId }, modules }`. `page.data.appState` is a STRING holding Transit-encoded JSON (`["~#iR",["^ ","n","appTemplate","v",…]]`: `~#iR` tagged records, `"^ "` map markers, `^<n>` back-references to earlier keys, `~m<epoch ms>` timestamps), so a parser needs a Transit reader, not `JSON.parse` alone. Inside, `appTemplate.plugins` maps each id to `{ type: widget\|frame, subtype: TextWidget2\|ButtonWidget2\|ContainerWidget2\|NavigationWidget2\|Frame…, template, position2 }`; `position2` is `{ type: "grid", col, row, width, height, rowGroup: body\|header, container, subcontainer, tabNum, stackPosition }`. In this sample `changesRecord[0]` (`MIGRATIONS_SUCCESS`) repeats the template as plain JSON; that is not guaranteed for every export. No Retool page documents any of it (b6), so it may change without notice |
| a4 | A JSON-with-hard-coded-query-results variant exists for support | VERIFIED | same page, "Export JSON with hard-coded query results" |

## b. ToolScript (Source Control and the ZIP export)

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| b1 | ToolScript is a JSX-style markup with the `.rsx` extension; nesting is parent-child (containers hold `Header`, `Footer`, `Body`, `View`; selects hold `Options`; tables hold `Columns`) | VERIFIED | https://docs.retool.com/source-control/concepts/toolscript, "Syntax" |
| b2 | File layout: `main.rsx` (entry), `functions.rsx` (functions and queries), `src/<componentId>.rsx` (large extracted components), `lib/<query>.sql\|.js` (query bodies, `query={include("./lib/q.sql", "string")}`), `metadata.json` (app version and flags), `.defaults.json`, `.positions/.<page>.positions.json` and `.mobilePositions.json` | VERIFIED | same page, "Toolscript files". The multipage sample (`export-sample/toolscript/`) has `main.rsx`, `header.rsx` (the shared header frame), one `src/<screenId>.rsx` per page (`<Screen id uuid title urlSlug …>` holding its queries and its `$main` `Frame`), `lib/*.sql` referenced from `src/` as `include("../lib/q.sql", "string")`, `metadata.json`, and `.positions/` with one `.<screenId>.positions.json` per page plus `.global_positions.json` for the header; no `functions.rsx` or `.defaults.json` |
| b2b | `metadata.json` fields | VERIFIED (one sample) | `export-sample/toolscript/metadata.json`: `toolscriptVersion`, `version`, `pageUuid`, `appTemplate.{appMaxWidth, pageCodeFolders, rootScreen, version}` |
| b3 | The positions and defaults dotfiles are "autogenerated and not designed to be human-readable"; their grid encoding (row, column, width, height) is not documented | VERIFIED (statement and encoding, one sample) | statement: same page. Encoding, read off `export-sample/toolscript/.positions/.inventory.positions.json` and `.addInventory.positions.json`: an object keyed by component id, each `{ container?, subcontainer?, rowGroup?, row?, col?, width, height?, stackPosition? }`. `col` is 0–11 and `width` 1–12 columns; `row` and `height` are in grid ROWS and fractional (`height: 0.6`, `7.6`, `3.8`); a key at its default is OMITTED (no `row`/`col` means 0; `form1` has no `height`); `container` names the parent component and `subcontainer` the view id inside it (`"d3404"`, `View id`), `rowGroup` `header` places a child in a container's header; `stackPosition.object.{ordinal, widthType, width, height}` orders children of a Stack. The JSON export spells the same fields in `position2` (a3) |
| b4 | Component order in the file follows the canvas: top to bottom, then left to right | VERIFIED | same page, "Syntax" |
| b5 | Elements are written `<Type id="name" prop="…" />`; bindings are Retool expressions `{{ other.value }}`; `<Import src="./src/x.rsx" />` stitches files; imports from outside the app root are unsupported | PARTIAL | same page, "Toolscript elements", for the element and binding syntax (and the sample agrees: `currentViewKey="{{ self.viewKeys[0] }}"`). But the 2026-09 sample's `main.rsx` writes `<App>` with `<Include src="./src/inventory.rsx" />`, not `<Import …>`: a parser accepts both |
| b6 | Retool advises against editing ToolScript by hand (no linting or type-checking); it is not a published grammar | VERIFIED | same page, "Edit Toolscript" |
| b7 | ToolScript needs self-hosted 3.6.0 or later (or cloud); YAML serialisation was removed in the Q2 2025 stable release | VERIFIED | same page, "Toolscript availability": "Toolscript is available to cloud instances and self-hosted instances on versions 3.6.0 and later" (read again 2026-10-20, unchanged). The 3.6.0 floor is for self-hosted only |
| b8 | "Export to Toolscript ZIP" is open to every Retool Cloud plan, Free included | PARTIAL | https://docs.retool.com/classic-apps/guides/app-management/import-export (read again 2026-10-20, unchanged; the page shows no plan badge) offers both exports from the App actions menu and the Apps tab with no plan condition, and b7 makes ToolScript available to cloud instances without one. No page names the Free plan explicitly, and no Free account was tried. Source Control, which also uses ToolScript, is a different feature |

## c. Components and layout

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| c1 | The classic component catalogue, by category: buttons (Button, Button Group, Link, Split/Dropdown/Toggle Button…), charts (Bar, Line, Pie, Mixed, Plotly JSON…), containers and forms (Container, Collapsible Container, Form, JSON Schema Form, Stack, Tabbed Container, Stepped Container, Wizard, Link Card), data (Table, Key Value, Filter, JSON Explorer, Reorderable List), date/number/select/text inputs, navigation (Tabs, Breadcrumbs, Pagination, Steps, Page Input), presentation (Text, Image, Statistic, Alert, Avatar, Divider, Progress, Timeline, Tags, Status, PDF, Video, Calendar…), repeatables (List View, Grid View, Container List View), custom (HTML, IFrame), integrations, legacy | VERIFIED | https://docs.retool.com/llms.txt (read 2026-10-19; copy removed 2026-12-18), every `classic-apps/reference/components/<category>/<type>` row |
| c2 | Canvas frames use a 12-column grid; components snap to it; frames grow by adding fixed-height rows; Main and Header columns scale with the viewport up to 1560px; the Sidebar is single-column | VERIFIED | https://docs.retool.com/classic-apps/concepts/ide, "Grid layout" |
| c3 | Default canvas max width 1200px (Inspector "Max width"); the mobile layout applies below 600px and only when a component is set to show on mobile | VERIFIED | same page |
| c4 | Stack is a flexbox container used instead of the 12-column grid; Container and Form extend the 12-column grid inside themselves | VERIFIED | https://docs.retool.com/classic-apps/guides/layout-structure/container (Stack); https://docs.retool.com/classic-apps/concepts/ide (Container, Form) |
| c5 | The row height in pixels | UNVERIFIED | stated only as "fixed-height rows" (https://docs.retool.com/classic-apps/concepts/ide); no export carries it either: both samples give heights in fractional row units only (b3). Searched 2026-10-20: the IDE, frames, layout and mobile-layout pages |

## d. Licensing and terms

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| d1 | "Customer will own all Customer Data and Custom Apps, but excluding the components of the Retool Platform" | VERIFIED | https://docs.retool.com/legal/customer-terms-of-service (read 2026-10-19; copy removed 2026-12-18), "What's Yours is Yours" |
| d2 | Retool owns the platform and licenses its object code "solely as necessary to use the Retool Platform" | VERIFIED | same, "And What's Ours is Ours" |
| d3 | A clause forbidding the parsing of an exported app or reverse engineering | UNVERIFIED (none found) | absent from the Customer Terms (grep for reverse, decompile, derivative, 2026-10-19) and from the User Terms (https://docs.retool.com/legal/user-terms-of-service, same grep); the Acceptable Use Policy was not read. Not legal advice |

## Verdict for the plan

- **Classic apps from the ToolScript ZIP: feasible offline.** The file layout and the element
  syntax are documented (b1–b5) and a real export is pinned (`export-sample/toolscript/`), from
  which the positions encoding is read (b3): 12 columns, fractional rows, defaults omitted. Accept
  both `<Include>` and `<Import>` (b5). The row height in pixels is unknown (c5), so vertical sizes
  map by row count, not pixels. Expressions `{{ }}` and queries have no Sovrium equivalent and are
  reported, not mapped. Per the docs the ZIP export is available on Retool Cloud with no stated
  plan condition (b7, b8), so the import need not require self-hosted 3.6.0.
- **Classic apps from the JSON export: feasible, secondary.** Its structure is now read off a real
  export (a3), but it needs a Transit decoder and is undocumented; ToolScript stays the planned
  input.
- **New-style apps: out of scope** (r0b).
