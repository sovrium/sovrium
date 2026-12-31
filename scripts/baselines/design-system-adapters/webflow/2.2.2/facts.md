# Webflow facts for the Sovrium Webflow import, pinned at `@webflow/designer-extension-typings` 2.2.2

Authored 2026-10-19. **Framing: Webflow is an IMPORT-ONLY migration
source**, like Retool and Notion, not a round-trip design tool. The import reads files the user
exported (the code-export ZIP for pages and tokens, the per-Collection CSV for CMS later); the CLI
never calls a Webflow API. Sections **c** (site export) and **f** (CMS, Logic) are therefore the
load-bearing ones; section **b** (Designer Extension) is kept for the record at LOW priority.

Every fact the plan rested on is listed with a verdict:

- **VERIFIED** — a primary source states it: pinned in this folder (path and line given) or cited by address.
- **VERIFIED (read, not kept)** — read in a genuine export or page on the date given, no copy pinned.
- **PARTIAL** — part of it is established; the row says which part is not.
- **DISPROVED** — a primary source contradicts it.
- **UNVERIFIED** — searched for and not established; the row says what was searched.

Sources: the typings (`reference/typings/*.d.ts.txt`, byte for byte, `.txt`-suffixed so that
`tsconfig.json`'s `include: ["scripts"]` never loads their global `webflow` declaration), the
Designer and Data API reference pages on `developers.webflow.com`, and Help Center articles, read on
2026-10-19 and cited by address. Those pages are Webflow's text and are not copied here.

## The export sample, and where its shape comes from

`export-sample/` holds a sample **written for this repository**, about an organisation that does not
exist (the Example Boat Library, on the reserved domain `boat-library.example`). It holds no file, no
text and no script of Webflow's or of any site made with Webflow.

| Folder | What | What it carries for the adapters |
| --- | --- | --- |
| `export-sample/site-export/` | one page in the shape of a code export | `index.html`, `css/{normalize,webflow,lending-a1b2c3.webflow}.css`, `js/webflow.js`: layout classes, Text Blocks for headings, links holding only an image, twelve dropdowns, gaps written `grid-row-gap` and `grid-column-gap` on fourteen steps plus 98px and 30px, no Variables. `normalize.css` and `webflow.css` are a few rules of ours; `webflow.js` is one comment |
| `export-sample/variables-css/` | the site stylesheet of an export that uses Variables | `css/boat-library.webflow.css`: 145 properties on `:root`, in the base-collection and the named-collection spellings (c5) |
| `export-sample/cms-csv/` | one CMS Collection CSV | `Example Boat Library - FAQs.csv`: five items, the system columns and the date format of f4 |

The shape follows public code exports and collection CSVs of 2024-09 to 2026-02, read on 2026-10-20
and **not kept**. What was read in them: each page opens with Webflow's two comments
(`<!--  This site was created in Webflow. https://webflow.com  -->` and `<!--  Last Published: … -->`),
carries `<meta content="Webflow" name="generator">`, a small script adding the `w-mod-js` class,
`data-wf-page` and `data-wf-site` on `<html>`, jQuery from Webflow's CDN with
`?site=<data-wf-site>`, and the `normalize.css` + `webflow.css` + `<site>.webflow.css` triple;
`webflow.js` sits in `js/`. **A sample of ours proves the adapters read this shape; it does not
prove that Webflow still writes it**: the rows below that rest on an export say when it was read. The
newest was of 2026-02, and none showed a variable mode or a component variant (c5b).

## a. Variables

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| a1 | Variable types are colour, size, percentage, number and font family | VERIFIED | https://help.webflow.com/hc/en-us/articles/33961268146323 ("Color variables Size variables Percentage variables Number variables Font variables"); `typings/variables.d.ts.txt` lines 511–534 (`createColorVariable`, `createSizeVariable`, `createNumberVariable`, `createPercentageVariable`, `createFontFamilyVariable`) |
| a2 | Variables live in collections; a site has a default collection and may have more | VERIFIED | `typings/api.d.ts.txt` lines 587, 597 (`getDefaultVariableCollection`, `createVariableCollection`); help article, "How to manage variables and modes in collections" |
| a3 | Collections have modes; a value can differ per mode | VERIFIED | `typings/variables.d.ts.txt` lines 511–534 (every `create*Variable` takes `modes?: {[VariableModeId]: value}`), 592–627 (`createVariableMode`, `getVariableModeByName`, `getAllVariableModes`) |
| a4 | A mode is applied **automatically by breakpoint** or **manually to a class** — there is no mode driven by `prefers-color-scheme` | VERIFIED | help article ("apply these new value sets: automatically – to your entire site design on a specific breakpoint, manually – to any class"); https://developers.webflow.com/designer/reference/create-variable-mode (`breakpointId?`); `typings/styles.d.ts.txt` lines 286–324 (`style.setVariableMode(collection, mode, options)`) |
| a5 | Light/dark therefore maps to a base mode (light) plus a MANUAL "Dark" mode set on a class (the body's, or a theme combo class), not to the OS setting | PARTIAL | follows from a4; that the help article's "theme" recipe is the intended dark-mode path is stated ("you can create 'themes' in your site using variable modes"); whether Webflow offers an OS-driven dark mode elsewhere is UNVERIFIED (none found in the typings or the Designer index) |
| a6 | Variables (and modes) can be created through the Designer API | VERIFIED | a1 and a3 rows; https://developers.webflow.com/designer/reference/create-color-variable; https://developers.webflow.com/designer/reference/create-variable-mode (ability `canModifyVariables`, branch Main, Design mode) |
| a7 | Aliases only between variables of the same type; a cross-collection alias reads the target's BASE mode value only | VERIFIED | help article, "How to use aliases" and the last paragraph |
| a8 | Variable values may be functions (`calc()`, `clamp()`) | VERIFIED | help article; typings `CustomValue` in the `modes` maps |
| a9 | Groups are a naming convention: `group/variable` | VERIFIED | help article, "How to manage variables in groups" — the DTCG path maps onto it |
| a10 | Plan limits on variables or modes | UNVERIFIED | none stated in the help article or the reference pages read; Webflow's pricing page was not read |

## b. Designer Extensions API (LOW priority: Webflow is import-only)

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| b1 | An extension runs client-side in an iframe inside the Designer, against the page open in the Designer | VERIFIED | https://developers.webflow.com/designer/reference/introduction ("client-side JavaScript APIs that execute in the browser via an iframe"), read 2026-10-19 |
| b2 | Elements can be inserted one at a time, as a preset, a component, a builder tree or a tag name: `append`, `prepend`, `before`, `after` | VERIFIED | `typings/elements-generated.d.ts.txt` lines 53–75 (`InsertOrMoveElement` accepts `ElementPreset`, `AnyComponent`, `BuilderElement` or `string`), the tag map above it (`div`, `section`, `nav`, `h1`…`h6`, `p`, `a`, `button`, `ul`/`ol`/`li`, `img`, `form`…) |
| b3 | ARBITRARY nested trees in one operation: `webflow.elementBuilder(webflow.elementPresets.DOM)`, then `append`, `setTag`, `setAttribute`, `setTextContent`, `setStyles` on each node | PARTIAL | https://developers.webflow.com/designer/reference/bulk-add-elements and `typings/builder-element.d.ts.txt`: VERIFIED, but **"only DOM elements can be created with the element builder"** — a builder tree is made of custom (DOM) elements, not native Div Blocks, Headings or Links. Native elements must be inserted one by one (b2) |
| b4 | Styles (classes) are created and given CSS properties whose values may be variables | VERIFIED | `typings/api.d.ts.txt` line 501 (`createStyle(name, {parent?})`, combo classes via `parent`); `typings/styles.d.ts.txt` line 138 (`setProperties(props, options)`, "You can use variables here as well"); the package's `styles-generated.d.ts` types each property as `string \| ColorVariable` / `SizeVariable` / … (read in the 2.2.2 tarball, not pinned here) |
| b5 | A custom attribute such as `data-sovrium-id` can be set: `element.setCustomAttribute(name, value)` on elements whose `customAttributes` is `true` | VERIFIED | `typings/elements-generated.d.ts.txt` lines 88–103; https://developers.webflow.com/designer/reference/custom-attributes/setCustomAttribute (ability `canDesign`, PRIMARY locale, Main branch). The page also says it "now can set any attributes" |
| b6 | …but a DOM element reports `customAttributes: false` and takes `setAttribute(name, value)` instead | VERIFIED | https://developers.webflow.com/designer/reference/dom-element, property table and "Set Attribute"; https://developers.webflow.com/designer/reference/elements/custom-attributes ("Using these methods with elements that don't have this property will return an error"). An adapter writes `data-sovrium-id` with `setAttribute` on builder/DOM nodes and `setCustomAttribute` on native ones, and reads both back |
| b7 | Components can be created from an element and listed: `registerComponent({name, group?}, root)`, `getAllComponents()`, `component.getRootElement()` | VERIFIED | `typings/api.d.ts.txt` lines 182–291; `typings/components.d.ts.txt` line 50 |
| b8 | A page's element tree can be read for export: `webflow.getAllElements()` (current page, or the component being edited), `getRootElement()`, `element.getChildren()`, `getStyles()`, `getAllCustomAttributes()`, `style.getProperties()` | VERIFIED | https://developers.webflow.com/designer/reference/get-all-elements (ability `canAccessCanvas`); `typings/api.d.ts.txt` lines 466, 484; `typings/elements-generated.d.ts.txt` lines 100, 180, 199 |
| b9 | Page creation and switching: `webflow.createPage()`, `createPageFolder()`, `switchPage(page)` | VERIFIED | `typings/api.d.ts.txt` lines 566, 576; `pages.d.ts` (read, not pinned) |
| b10 | A WHTML serialiser (`getWHTML`, `insertElementFromWHTML`) exists | PARTIAL | declared OPTIONAL (`?`) in `typings/api.d.ts.txt` lines 134–175 and absent from the Designer reference index (`developers.webflow.com/designer/llms.txt`, 2026-10-19): treat as unreleased; do not build on it |
| b11 | How an extension gets a file out to the user (download from the extension iframe, clipboard) | UNVERIFIED | the introduction page, the bulk-add page and a web search for "Designer Extension download file Blob" (2026-10-19) say nothing; whether the iframe's sandbox allows `<a download>` is unknown. The plan must prove it on a real extension before relying on it; the fallback is the extension showing the JSON in a textarea to copy |
| b12 | Writes need the page on the primary locale, Main branch and Design mode | VERIFIED | Designer Ability tables in https://developers.webflow.com/designer/reference/custom-attributes/setCustomAttribute, https://developers.webflow.com/designer/reference/create-variable-mode |

## c. Site export (code export ZIP)

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| c1 | Code export is available on paid **Workspace** plans only; Site plans cannot export | VERIFIED | https://help.webflow.com/hc/en-us/articles/33961386739347 ("Code export is only available on Workspace plans — that is, Site plans do not include the ability to export your site's code"), updated 2025-10-31 |
| c2 | The ZIP holds a CSS folder (`<site-name>.css`, `webflow.css`, `normalize.css`), a JS folder, an images folder, and one `.html` per page | VERIFIED (read, not kept) | the folders are `css/`, `js/`, `images/` (and `fonts/` for uploaded fonts) beside the `.html` files, in three code exports of 2025 read 2026-10-20; `export-sample/site-export/` has the same layout. The site stylesheet is `<site-slug>.webflow.css`, with a 6-hex suffix when the slug is not unique (the sample's `lending-a1b2c3.webflow.css`); its links in the HTML are relative (`css/normalize.css`, `css/webflow.css`, `css/<site>.webflow.css`, `js/webflow.js`), but jQuery is NOT in the ZIP: it loads from `d3e54v103j8qbb.cloudfront.net` |
| c3 | Not exported: CMS content, User Accounts, Ecommerce, code components, password protection, forms processing, site search, and every locale but the primary | VERIFIED | same article, "What your exported files don't include" |
| c4 | Custom attributes survive into the exported HTML | VERIFIED (read, not kept) | two code exports of 2025-07 and 2025-09, read 2026-10-20, carry user-set attributes verbatim (six of one name in the first, ten in the second). The sample's `index.html` sets none of its own; Webflow's own attributes there are `data-w-id` (interactions), `data-hover`/`data-delay` (dropdowns) |
| c5 | Variables reach the exported CSS as CSS custom properties | VERIFIED (read, not kept; export of 2025-09) | one `:root` block; a base-collection variable is `--<group>--<name>` (in the sample `--spacing--15`, `--gray-palette--50`) or `--<name>` when ungrouped (`--body-m-light`); a named collection's is `--<collection>---<group>--<name>` (`--mooring-desk---brand-colors--deep-water`), with **no** leading underscore, where webflow.com's own published CSS, read 2026-10-19 and not kept, writes `--_<collection>---…`: the spelling the variables article says "will be changing soon" did change between the two, so a parser accepts both. Values are literals; uses are `var(--…)`. A site without variables writes no `:root` at all (as `site-export/css/lending-a1b2c3.webflow.css`). A deleted-but-referenced variable is written `--<group>--<name>\<deleted\|variable-<uuid>\>` (an export of 2025-07, read, not kept) |
| c5b | Modes and component variants reach the CSS as class-scoped overrides of the same properties | PARTIAL (observed on webflow.com's published CSS only) | webflow.com's published CSS, read 2026-10-19 and not kept: `.section:where(.w-variant-<uuid>){…--colors--background:var(--_color---neutral--black)}`. No EXPORT read has a mode or a variant: none redefines a custom property outside `:root` or has a `w-variant`, so the sample has neither. Still UNVERIFIED for the ZIP, and whether a manual mode on a class is written the same way |
| c7 | Elements carry `data-wf-element-id`, `data-wf-native-id-path` and `data-wf-component-context` in the export ZIP | DISPROVED (exports of 2025-05 to 2026-02) | zero occurrences in four code exports read 2026-10-20 and not kept, so the sample has none. They appear on webflow.com's published HTML only (196, 196 and 193 elements, 2026-10-19). An export's only per-element ids are Webflow's `data-w-id` on elements with interactions; `data-wf-page` and `data-wf-site` sit on `<html>`. Re-import identity must come from elsewhere (a custom attribute, c4) |
| c6 | Component classes are prefixed `w-` | VERIFIED | export article FAQ |

## f. CMS and automations (future scope; verdicts only)

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| f1 | Each CMS Collection exports as its own CSV, from the Collections panel | VERIFIED | https://help.webflow.com/hc/en-us/articles/33961342531859 |
| f2 | Field types: plain text, rich text, image, multi-image, video, link, email, phone, number, date/time, switch, color, option, file, reference, multi-reference | VERIFIED | https://help.webflow.com/hc/en-us/articles/33961390084499 |
| f3 | Reference and multi-reference fields do not survive a CSV round trip: they are re-created as plain text and re-linked by hand | VERIFIED | https://help.webflow.com/hc/en-us/articles/33961342531859 |
| f4 | The CSV header encodes each field's TYPE | DISPROVED | a collection CSV with items of 2024-09, read 2026-10-20 and not kept; `export-sample/cms-csv/Example Boat Library - FAQs.csv` has its shape: the header is field NAMES plus Webflow's system columns, `Question,Slug,Collection ID,Locale ID,Item ID,Created On,Updated On,Published On,Answer,…`; rich text is HTML in the cell, dates are `Mon Jan 06 2025 09:00:00 GMT+0000 (Coordinated Universal Time)`. The file is named `<Site name> - <Collection name>.csv`, has no BOM. Types must be inferred from values. An older export (2022, read, not kept) has no `Locale ID` column, so the system columns vary by date |
| f5 | CMS content is NOT in the code-export ZIP (Collection lists render their empty state) | VERIFIED | c3 |
| f6 | Webflow Logic (automations) can be exported | DISPROVED | https://help.webflow.com/hc/en-us/articles/36045959707667: "As of June 27, 2025, Logic is disabled on all Webflow sites … Existing Logic flows are disabled"; there is nothing to export |

## d. XscpData clipboard format

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| d1 | Webflow's copy/paste payload is a JSON document typed `@webflow/XscpData` | UNVERIFIED | no Webflow-published source: absent from the typings, the Designer reference index, the Data API v2 index and a web search for `"@webflow/XscpData"` (2026-10-19). It is community-observed only. Nothing is pinned for it, and it stays out of v1 as the plan says |

## e. Data API

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| e1 | The Data API cannot build or restructure a page's element tree | VERIFIED | https://developers.webflow.com/data/v2.0.0/llms.txt: the Pages endpoints are list, get/update metadata, get content and update content; there is no create-page, create-element or move endpoint. https://developers.webflow.com/data/reference/pages-and-components/pages/get-content returns content nodes only (`text`, `image`, `component-instance`, `text-input`, `select`, `submit-button`, `search-button`); https://developers.webflow.com/data/reference/pages-and-components/pages/update-static-content updates those nodes' text and properties, **in secondary locales only** |
| e2 | The Data API has no Variables endpoints | VERIFIED | no "variable" in https://developers.webflow.com/data/v2.0.0/llms.txt |
| e3 | Consequence for the plan: page trees and variables go through a Designer Extension; the Data API is not an alternative | VERIFIED | e1, e2 |

## Verdict for the plan (import-only)

- **Pages and tokens from the code-export ZIP: feasible.** The shape is read off real exports
  and sampled in `export-sample/`: one HTML per page plus `css/` and `js/` (c2), variables as `:root` custom
  properties in two spellings of the non-base prefix (c5), custom attributes kept (c4), and no
  `data-wf-element-id` (c7, DISPROVED), so identity rides on a custom attribute. Modes and variants
  in an export stay unproven (c5b). It needs a paid Workspace (c1) and drops CMS and non-primary
  locales (c3).
- **CMS: per-Collection CSV, future scope** (f1–f4); untyped header (f4), references need
  re-linking (f3).
- **Logic: nothing to import** (f6, sunset).

The earlier extension-based verdicts, kept for the record:

- **Webflow tokens: feasible through the extension.** Variables, collections, modes and binding a
  class property to a variable are all in the Designer API (a1–a9, b4). Dark is a manual mode on a
  class, not an OS-driven one (a4/a5).
- **Webflow pages via the extension: feasible with two conditions.** Building (b2, b3, b4, b5),
  tagging (b5/b6), components (b7) and reading back (b8) are verified. The conditions: native
  elements are inserted one at a time because the bulk builder only makes DOM elements (b3); and
  getting the JSON out of the extension (b11) is unproven and must be shown on a real extension in
  W6, with copy-from-a-textarea as the fallback.
- **Webflow site-export import (`webflow-site`): secondary.** It needs a paid Workspace (c1) and drops
  CMS and non-primary locales (c3); custom attributes are kept (c4) and variables spelled as c5 says.
- **XscpData: out of v1** and unpinned (d1).
