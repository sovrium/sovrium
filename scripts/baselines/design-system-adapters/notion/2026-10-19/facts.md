# Notion pages as a page-import source, snapshot 2026-10-19

Authored 2026-10-19. **Import only**: the CLI reads a ZIP the user exported from Notion and never
calls the Notion API. Primary source: Notion's help article "Export your content"
(https://www.notion.com/help/export-your-content), read on 2026-10-19 and cited below as
"the export article"; no copy is kept, the text being Notion's. Verdicts:

- `VERIFIED` — a primary source states it.
- `VERIFIED (read, not kept)` — read in a genuine export on the date given, no copy pinned.
- `PARTIAL` — part of it is established; the row says which part is not.
- `DISPROVED` — a primary source contradicts it.
- `UNVERIFIED` — searched for, not established.

## The export sample, and where its shape comes from

`export-sample/` holds a sample **written for this repository**, about an organisation that does not
exist (the Example Boat Library, on the reserved domain `boat-library.example`). It holds no file, no
text and no stylesheet of Notion's or of any workspace made with Notion. Its page ids and its two
export ids are made up; they all start with `b0a70000`.

| Folder | What | What it carries for the adapter |
| --- | --- | --- |
| `export-sample/html/` | a workspace page and its three sub-pages, in the shape of an HTML export | the root `index.html` (a7c); the link-to-page figures and the folder of sub-pages (a7); `Boat Photos`: five attached files, one name kept, one percent-encoded twice, three that lost characters; `Care Guide`: each common block type once; `Lending Rules`: line breaks, nested quotes and callouts, list items, block and inline equations with their TeX, links to pages. The five `.jpg` files the page names are not in the sample. The stylesheet is a few rules of ours |
| `export-sample/markdown/` | six pages, two title-only stubs, and a full-page database, in the shape of a Markdown & CSV export | a sub-page linked from inside a to-do list; four linked views whose CSVs are absent (a8); the two CSVs of a database and its four row pages (d3, d3b); to-dos, dividers and headings (b2b) |

The shape follows two genuine, publicly available exports read on 2026-10-20 and **not kept**: an HTML export of a
four-page workspace (entries dated 2024-12-20) and a Markdown & CSV export of a starter workspace
(281 files, entries dated 2025-08-06). What was read in them is in the rows below, marked
`VERIFIED (read, not kept)`. **A sample of ours proves the adapter reads this shape; it does not
prove that Notion still writes it**, and neither export read is current: a change in Notion after
2025-08 is not covered.

## a. Export formats and the ZIP

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| a1 | A page or database exports as PDF, HTML, or "Markdown & CSV" | VERIFIED | the export article, "Export as PDF", "Export as HTML", "Export as Markdown & CSV" |
| a2 | HTML: a ZIP with an HTML version of the page(s); with "Include subpages" each sub-page sits in its own folder, with its images and assets saved separately | VERIFIED | the export article, "Export as HTML" |
| a3 | Markdown & CSV: a non-database page becomes a Markdown file; a full-page database becomes a CSV with one Markdown file per sub-page (row) | VERIFIED | the export article, "Export as Markdown & CSV" |
| a4 | A database exports one view only, the current or the default one; all views at once is unsupported; a Form view cannot be exported | VERIFIED | the export article, the note at the top and the database paragraph |
| a5 | "Create folders for subpages" can be unchecked to put everything in one folder (Windows 260-character path limit) | VERIFIED | the export article, FAQ |
| a6 | HTML exports can include page- and block-level comments | VERIFIED | the export article, "Export as HTML" |
| a7 | File and folder names carry the page id: `<Title> <32 lowercase hex>.html` / `.md` / `.csv`, a sub-page folder `<Title> <32 hex>/` beside its parent's file; links are relative and percent-encoded (`Borrowing%20a%20Boat%20b0a7…020/What%20to%20Bring%20b0a7…021.md`); a database row named after a date title keeps Notion's `@` (`@March 2, 2026 b0a7…040.md`) | VERIFIED (read, not kept) | every file name and every link of both exports; the sample has the same names, in the links of `markdown/…/Borrowing a Boat b0a7…020.md` and the `link-to-page` figures of `html/…/Library-Handbook b0a7…001.html` |
| a7b | The ZIP holds one root folder `Export-<uuid>/`, and the archive itself is named `Export-<uuid>-Part-1.zip` | VERIFIED (read, not kept) for the inner ZIP / PARTIAL for the outer one | both exports had that root inside a `…-Part-1.zip`. Each arrived as that ZIP wrapped in a second one, which a parser should accept but which no Notion page states |
| a7c | An HTML export carries a root `index.html` listing the workspace (`Workspace identifier`, `Workspace name`) and every page as a nested `<ul id="id::<uuid>">` tree of relative links | VERIFIED (read, not kept) | the HTML export; the sample's `html/…/index.html` has the same shape. The Markdown sample has no `index.html` |
| a8 | How an INLINE database (inside a page, not full-page) is laid out in the ZIP | PARTIAL | in the Markdown export read, a page writes each inline (linked) database as a link `[<view title>](<Page>%20<id>/<db title>%20<id>.csv)`; the page's folder held a title-only stub for the named views and NONE of the four linked CSVs. So a linked view exports as a link and a stub page, not as data. `markdown/…/Front Desk b0a7…023.md` has that shape. An inline database that owns its rows was in neither export, and the HTML one had no database at all |
| a9 | Workspace export ("Export all workspace content", HTML / Markdown / CSV, desktop or web, up to 30 hours, link valid 7 days); private pages of others and some teamspace content are left out | VERIFIED | the export article, "Export your entire workspace" |
| a10 | Which plans can export: single page/database export has no stated plan limit; PDF "Include subpages" is Business or Enterprise; workspace PDF export is a separate pricing-page line | PARTIAL | the export article (PDF subpages); https://www.notion.com/pricing lists "Export entire workspace as HTML, Markdown, & CSV" and "Export entire workspace as PDF" but the plan columns were not legible in the fetched text. Enterprise owners can disable exporting (FAQ) |
| a11 | An exported workspace cannot be re-imported into Notion as-is | VERIFIED | the export article ("You can't instantly recreate your workspace by reuploading your exported workspace content") |

## b. Block types in the export

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| b1 | In Markdown, callout blocks are written as HTML, "as there is no Markdown equivalent" | VERIFIED | the export article, "Export as Markdown & CSV" |
| b2 | How blocks appear in **HTML** | VERIFIED (read, not kept) for the blocks present | the HTML export; `html/…/Care Guide b0a7…003.html` and `Lending Rules b0a7…004.html` have the same markup: page = `<article class="page sans"><header><h1 class="page-title">…</h1><p class="page-description">` + `<div class="page-body">`; every block carries `id="<dashed uuid>"`; paragraphs `<p id class="">`, headings `<h1>`–`<h3>`, `<ul class="bulleted-list">`, `<ol type="1\|a\|i" class="numbered-list">`, `<ul class="to-do-list">`, toggles `<ul class="toggle"><li><details open=""><summary>`, callouts `<figure class="block-color-<colour>[_background] callout">`, code `<pre class="code">` (a Prism script and stylesheet linked before it), quotes `<blockquote>`, dividers `<hr>`, nested children `<div class="indented">`, table of contents `<nav class="… table_of_contents">`, page links `<figure class="link-to-page">`, images `<figure class="image">`, equations `<figure class="equation">` pre-rendered with KaTeX. Columns, simple tables, embeds and synced blocks were NOT in the export: still UNVERIFIED |
| b2b | How blocks appear in **Markdown** | PARTIAL | the Markdown export read; `markdown/…/Season Plan b0a7…027.md`, `Weekly Checklist b0a7…028.md` and `Borrowing a Boat b0a7…020.md` have the same grammar: `# <title>` first line, `##`/`###` headings, `---` dividers, to-dos `- [x]  ` / `- [ ]  ` (two spaces after the box), sub-page links as relative `.md` links indented under their list item, files written with no trailing newline. The export had no callout, toggle, column, table, code or image block, so those stay UNVERIFIED for Markdown (b1 says callouts become HTML) |
| b3 | Images and attachments are separate files beside the page, not inlined | VERIFIED | a2 (HTML); PDF section ("folders of images and other assets") |

## c. Which format to parse

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| c1 | Markdown is lossy for at least one block type (callouts fall back to raw HTML) | VERIFIED | b1 |
| c2 | HTML is therefore the format that can carry every block, and the one to parse first | VERIFIED (read, not kept) for that pair of exports | b2: the HTML export names every block's type in a class and its identity in an `id`; the Markdown export (b2b) keeps neither ids nor block types beyond what Markdown spells. HTML's stability across Notion releases is still undocumented: the HTML export read is from 2024-12 |

## d. Whether the Notion API is needed

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| d1 | The export is produced in Notion's UI and downloaded as a ZIP (or emailed as a link for large exports); no API is involved | VERIFIED | the export article, every "On desktop" procedure and the workspace section |
| d2 | Programmatic workspace export exists only as an Admin API in beta on Enterprise, behind an admin bot and token | VERIFIED | the export article, workspace section. Not used: the CLI stays offline |
| d3 | The CSV header carries property TYPES | DISPROVED | the Markdown & CSV export read; `markdown/…/Dock Checks b0a7…022.csv` has the same shape: the header is names only (`Date,Ropes checked,Lights tested,Gate locked`), checkboxes are `Yes`/`No`, dates are display text (`March 2, 2026 8:15 AM`), the title cell keeps a trailing space (`"@March 2, 2026 "`), and the file opens with a UTF-8 BOM. Types must be inferred from values, or reported as a gap; never an API call |
| d3b | A full-page database exports TWO CSVs: `<db> <id>.csv` with the exported view's visible properties and `<db> <id>_all.csv` with every property | VERIFIED (read, not kept) | the same export; `markdown/…/Dock Checks b0a7…022_all.csv` adds `Full date`, absent from the view's CSV; each row page (`Dock Checks <id>/@Today b0a7…043.md`) lists every property as `Name: value` lines under its `#` title |

## Verdict for the plan

**Notion pages from the HTML export ZIP: feasible offline.** The container (a1–a7c) and the
markup of the common blocks (b2) were read off a genuine export, and `export-sample/html/` carries
that shape; HTML is the format to parse (c2). Still open: columns, simple tables, embeds and synced blocks in
either format (b2, b2b), and an inline database that owns its rows (a8). Databases arrive as
untyped CSV of values (d3, d3b), a data import for later. Both exports read predate 2025-09.
