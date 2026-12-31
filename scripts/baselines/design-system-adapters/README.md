# Design-system adapter contracts

Pinned samples of the token formats the design-system bundle's provider adapters
write and read ([ADR-022 A11](../../../docs/architecture/decisions/022-admin-dashboard-operational-data-console.md)
for the export side, A12 for `sovrium design-system import`). Each adapter is tested against the
folder of the contract it targets, never against a format remembered from memory.

The **API and data** contracts of the same vendors (Airtable records, Notion data sources, the
Webflow CMS Data API and its form webhook) are the migration import's, pinned under
[`../import-sources/`](../import-sources/README.md); each folder there links back to the page
folder here that shares its vendor, and neither tree copies the other's files.

## Layout

```
<provider>/<version>/
  manifest.json        provenance: source URLs, retrieval date, what the folder pins,
                       what was verified and what was not, how to re-pull, and the
                       bytes + sha256 of every other file in the folder
  import-contract*     what Sovrium EMITS for that provider (the export adapter's target)
  export-sample*       what that provider EXPORTS (the import adapter's input): a real export where
                       its licence allows a copy, else a sample of ours in the same shape
  reference/           source files of the provider kept under an open licence, never its
                       documentation: facts.md states what a page says and cites its address
```

| Folder | Pins |
| --- | --- |
| `claude-design/0.2.47/` | the Design System artifact type's `project/tokens.json` (contract 0.2.47) |
| `figma-dtcg/2026-10-17/` | Figma's native Variables DTCG import profile (px, seconds, one file per mode) |
| `tokens-studio/2.13.0/` | Tokens Studio's sets, `$themes` and `$metadata` (also what Penpot reads) |
| `style-dictionary/5.7.0/` | Style Dictionary sources, legacy and DTCG, its `config.json`, and the `css/variables` `selector` option a dark config uses |
| `dtcg/2025.10/` | the DTCG 2025.10 resolver and value shapes |
| `claude-design-canvas/0.2.47/` | the Design canvas project (`canvas.json` v3 + `.dc.html` boards) the page adapter writes and parses, and the Sovrium profile on it |
| `penpot/2.18.3/` | the `.penpot` ZIP (binfile v3): manifest, entry paths, shape, flex-layout and plugin-data schemas |
| `figma-plugin/1.143.0/` | the Figma Plugin API the Sovrium plugin builds against (auto layout, variants, Variables binding, plugin data, file in/out) |
| `webflow/2.2.2/` | Webflow as an import-only source: the code-export ZIP and CMS CSV facts (plus the Designer Extensions API, low priority), each with a verdict in `facts.md`; samples of ours in the shape Webflow exports (a page, a Variables stylesheet, a CMS CSV) |
| `retool/classic-2026-10-19/` | Retool classic apps as an import-only source: the JSON and ToolScript exports, the component catalogue and 12-column grid; one real export of each format |
| `notion/2026-10-19/` | Notion pages as an import-only source: the HTML and Markdown & CSV export ZIPs; a sample of each, unpacked and written here |
| `airtable-interfaces/2026-10-19/` | why an Airtable Interfaces page import is DEFERRED (no layout export, no interfaces API) |

Every file carries an `origin` in its manifest row: `upstream-verbatim` (downloaded byte for
byte), `transcribed` (copied from a tool's output because it could not be downloaded),
`derived` (an existing file minimally changed, the change named) or `authored` (written here,
from the rules the folder's sources state). Only the first is a byte pin of upstream; the
manifest's `unverified` list says what each folder has not proven.

The first three are somebody's own text, so their row states the `licence` that lets us
redistribute it and the `licenceNotice` that carries its terms; the gate refuses a row without them.
A vendor's documentation, help page or example payload with no such licence is never copied here.

A page-adapter folder also holds a `facts.md` (or, for the canvas, `sovrium-profile.md`), written in
our own words: one row per format fact the adapter relies on, each `VERIFIED`, `PARTIAL`,
`DISPROVED` or `UNVERIFIED` with the pinned file and line, or the URL, it was read from. A typings file is pinned with a `.txt` suffix
(`plugin-api.d.ts.txt`): `tsconfig.json` includes `scripts/`, and a `.d.ts` here would declare its
globals (`figma`, `webflow`) into the repository's typecheck.

## Rules

- **Never edit a pinned file.** `Design Adapter Contract Drift`
  (`scripts/drift/check-design-adapter-contract-drift.ts`, `--skip-design-adapter-contract-drift`)
  holds every file to its manifest row and fails on an unlisted file. A hand edit is a finding.
- **A provider changing its format is a NEW folder**, `<provider>/<new version>/`, added in the
  same change-set as the adapter work that targets it. The old folder stays until no adapter
  targets it.
- **Re-pull** as the folder's manifest `repull` says, then regenerate that manifest's `bytes` and
  `sha256` rows in the same commit.
- This directory is excluded from Prettier: a formatter rewriting a file would read as a changed
  contract.
