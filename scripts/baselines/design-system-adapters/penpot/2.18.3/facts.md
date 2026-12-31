# Penpot `.penpot` export (binfile v3), pinned at Penpot 2.18.3

Authored 2026-10-19 from the upstream files in `reference/` (MPL-2.0) and from one real export, called
"the starter template" below and described in the last section; it is not kept here.
Every row names the file and line it was read from. `UNVERIFIED` means it was looked for and
not established.

## Container

| Fact | Verdict | Where |
| --- | --- | --- |
| A current `.penpot` is a ZIP (`PK\x03\x04`), written by `export-files` in `binfile/v3.clj` | VERIFIED | `reference/binfile-v3.clj` (`java.util.zip.ZipOutputStream` import; `write-entry!`), and the starter template opens with `unzip` |
| Older `.penpot` files are a binary format (v1, first bytes `01 0b 1a 86`), not a ZIP | VERIFIED | `backend/test/backend_tests/test_files/template.penpot` and most of `penpot/penpot-files` (probed 2026-10-19); an importer must reject them rather than mis-parse |
| `manifest.json` at the root: `{type: "penpot/export-files", version: 1, generatedBy, referer?, files: [{id, name, features}], relations: [[file-id, library-id]]}` | VERIFIED | `schema:manifest`, lines 55–68; write at lines 393–400; the starter template's own manifest (it also carries `projectId`, outside the schema) |
| JSON keys are camelCase on disk (`generatedBy`, `parentId`, `layoutFlexDir`) though the Clojure schema is kebab-case | VERIFIED | the `sm/json-transformer` encoders under `;; --- ENCODERS` (from line 89); every JSON file of the starter template |
| The reader turns the keys back into kebab-case, so Penpot's sources name `:layout-flex-dir` where the file says `layoutFlexDir`; `tokens.json` alone is read with its keys as written | VERIFIED | `reference/binfile-v3.clj` lines 499 and 589 (`:key-fn json/read-kebab-key`), 594 and 700 (`read-plain-entry`) |
| A page record holds no `objects`: `id`, `name`, `index`, `background`, `options`, `guides`, and `flows` in some; its shapes are the files of the page's folder | VERIFIED | the five page records of the starter template |
| Entry paths: `files/<file-id>.json`; `files/<file-id>/pages/<page-id>.json`; `files/<file-id>/pages/<page-id>/<shape-id>.json` (one file per shape); `files/<file-id>/components/<id>.json`; `…/colors/<id>.json`; `…/typographies/<id>.json`; `…/media/<id>.json`; `…/tokens.json`; `…/plugin-data.json`; `…/thumbnails/<tag>/<page-id>/<frame-id>.json`; storage blobs as `objects/<id>.json` + `objects/<id>.<ext>` | VERIFIED | write paths lines 252–370, read patterns lines 497–609 |
| A page's root frame is the shape `00000000-0000-0000-0000-000000000000` | VERIFIED | every page folder of the sample holds that shape; shapes' `parentId`/`frameId` point at it |
| The file record carries a data `version` (58 in the sample) and the importer migrates it | PARTIAL | its file record (`"version": 58`); `binfile/migrations.clj` exists at the tag but is NOT pinned here |

## Shapes

| Fact | Verdict | Where |
| --- | --- | --- |
| Shape `type` is one of `frame`, `group`, `bool`, `rect`, `path`, `text`, `circle`, `svg-raw`, `image` | VERIFIED | `reference/types-shape.cljc`, `shape-types`, line 70 |
| A shape lists its children by id in `shapes`, and names its `parentId` and `frameId` | VERIFIED | the shape records of the starter template |
| Flex layout on a frame: `layout` (`flex` or `grid`), `layoutFlexDir` (`row`, `row-reverse`, `column`, `column-reverse`), `layoutGap {rowGap, columnGap}` + `layoutGapType` (`simple`/`multiple`), `layoutPadding {p1,p2,p3,p4}` + `layoutPaddingType`, `layoutWrapType` (`wrap`/`nowrap`), `layoutAlignItems`, `layoutJustifyContent`, `layoutAlignContent` | VERIFIED | `reference/types-shape-layout.cljc` lines 17–60 and `schema:layout-attrs` from line 110; the sample frame carries every one of them |
| Item sizing: `layoutItemHSizing` / `layoutItemVSizing` ∈ `fill`, `fix`, `auto`; `layoutItemMargin {m1..m4}`, min/max w/h, `layoutItemAbsolute`, `layoutItemZIndex` | VERIFIED | same file, lines 33–43 and 170 onwards |
| `layoutPadding` `p1..p4` is top, right, bottom, left; with `layoutPaddingType: simple` only `p1` (top and bottom) and `p2` (right and left) count | VERIFIED | `reference/types-shape-layout.cljc` line 331, `paddings` (`{pad-top :p1 pad-right :p2 pad-bottom :p3 pad-left :p4}`) |
| A flex frame's `shapes` list its children from last to first in reading order | VERIFIED | all 29 flex frames of the starter template whose two or more children are placed by the layout: their positions along the main axis run in reverse of `shapes`, once a `*-reverse` direction is accounted for |
| Text content structure (`content` root → paragraph-set → paragraph → text leaves) | UNVERIFIED in this folder | `common/src/app/common/types/text.cljc` holds it and is not pinned; pin it with the adapter work |
| Components (v2): `files/<id>/components/<id>.json`, instances carry `componentId`, `componentFile`, `shapeRef`, `mainInstance` | PARTIAL | component path VERIFIED (v3.clj line 346); the instance keys are seen in the iOS sample (`shapeRef`) and the schema, but variants (`variants/v1`) were not inspected |

## Plugin data

| Fact | Verdict | Where |
| --- | --- | --- |
| A shape may carry `plugin-data` (`pluginData` on disk): a map of namespace keyword → map of string → string | VERIFIED (schema) | `reference/types-shape.cljc` line 236; `reference/types-plugins.cljc` `schema:plugin-data` |
| A plugin's PRIVATE data is stored under the keyword `:plugin/<plugin-id>`; SHARED data under `:shared/<namespace>` | VERIFIED (source) | `reference/plugins-shape.cljs` lines 1119–1174 (`setPluginData`, `setSharedPluginData`) |
| Writing plugin data needs the plugin permission `content:write` and the shape's page to be the active page | VERIFIED (source) | same lines |
| File-level plugin data travels in `files/<id>/plugin-data.json` | VERIFIED (source) | `binfile-v3.clj` line 609 |
| How the namespaced keyword key is spelled in the exported JSON (`"shared/sovrium"`?) | UNVERIFIED | no sample in `penpot/penpot-files` carries `pluginData` (grep of the starter template, 2026-10-19). An adapter that writes `.penpot` directly must round-trip one through a real Penpot export first |
| Plugin API typings `@penpot/plugin-types` 1.5.0 at the tag: `setPluginData(key, value)`, `setSharedPluginData(namespace, key, value)`, `getSharedPluginData` | VERIFIED | `plugins/libs/plugin-types/index.d.ts` lines 3459–3504 at tag 2.18.3 (not pinned: the adapter writes the file, it is not a Penpot plugin) |

## The sample

"Just Another Project Starter Template" comes from `penpot/penpot-files`
(https://github.com/penpot/penpot-files/tree/be9b1c33ff7546f2a5246b4c52a96f1183c2fe35), last changed there 2025-01-14 and written by
`penpot/develop` on 2025-01-13, so it predates 2.18.3: it shows the shape of an export, while the
2.18.3 sources show what the current reader accepts. That repository
states no licence for the file, so no copy is kept; a test that needs one builds it from the schemas.
