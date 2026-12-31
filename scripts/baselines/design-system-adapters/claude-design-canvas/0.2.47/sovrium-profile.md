# The Sovrium profile of a Claude Design canvas (contract 0.2.47)

Authored 2026-10-19, revised 2026-12-24. The upstream contract is the guidance the Design artifact
type carries, read on 2026-10-19. That text is Anthropic's and is not copied here; this file states,
in our own words, the facts the Sovrium page adapter relies on, what it adds, and what it must
tolerate when it reads a canvas back. Rows marked `UNVERIFIED` were looked for and not established.

## Which format the in-Claude Design artifact uses

| Fact | Verdict | Where |
| --- | --- | --- |
| The **Design** Artifact type in Claude serves a canvas as `project/canvas.json` (index `v: 3`) plus one `project/<path>.dc.html` per artboard | VERIFIED | the type's own guidance, read on 2026-10-19 |
| The Design type names contract `"0.2.47"`, the same contract id the Design System type (`claude-design/0.2.47/`) names | VERIFIED | the type's own guidance |
| The standalone claude.ai/design product closes on 2026-12-14 and design work continues as Design artifacts in Claude | UNVERIFIED | no announcement was read. What IS verified is that the in-Claude Design artifact uses the format pinned here |
| The canvas a design-system project points at is recorded in `designSystems` with `{title, namespace, artifact, version, copiedAt}` and the system's `tokens.json` installed at `project/ds/<folder>/tokens.json` | VERIFIED | the type's own guidance |

## What Sovrium stamps (the export side)

Sovrium's own canvas, `docs/user-stories/template-apps/canvas/`, is the worked example; its
generator (`generator/gen.mjs`, `generator/parts.mjs`) is the code the page adapter's pure-TS
stamping replaces (plan §4).

| Rule | Source |
| --- | --- |
| Every drawn component carries `data-kit="<component type>"`, the type being a name in the engine's catalogue (`sovrium design-system --format json`, `catalogue`); a board naming a type outside it is refused | `generator/parts.mjs` header; `gen.mjs --check` |
| A layout spacer that is not content carries `data-spacer`; a run the engine itself paints below AA carries `data-ec` | `canvas/README.md`, "generator/harness.html" row |
| One `page` per Sovrium app page group (the template), boards keyed `<page-id>/<Name>.dc.html`, `Main.dc.html` the entry | `export-sample/canvas.json` |
| Fonts are relative `@font-face` URLs plus a Google Fonts `css2` link in `<helmet>` | `export-sample/HelloWorldHome.dc.html` |

`data-sovrium-id` (the page-node identity the round trip keys on) is NOT in the stamped boards
today: it arrives with W3's render option. A W4a fixture that carries it is a new file here.

## What the import side must tolerate

| Fact | Verdict | Where |
| --- | --- | --- |
| The editor re-saves `canvas.json` with ONE-space JSON indentation and non-ASCII characters raw, and reorders `createdOnFiles` as `{at, v}` | VERIFIED | `export-sample/canvas.json` is a subset of the repository's `project/canvas.json`, which was read back from the published canvas byte-identical (2026-10-01) and equals `json.dumps(…, indent=1, ensure_ascii=False)` with no trailing newline |
| A re-save may ADD keys the writer never sent (`attachments: {}` was added once) and DROP optional ones (sticky notes lost `maxW`) | VERIFIED | `canvas/README.md`, its read-back rows |
| A person may edit any board by hand, so a parsed board may lose or move stamps | VERIFIED | the type's own guidance |
| `.dc.html` is HTML with `<x-dc>`, `<helmet>`, `<sc-for>`, `<sc-if>`, `<dc-import>` and `{{hole}}` lookups; inline `style` is what the properties panel edits | VERIFIED | the type's own guidance |
| A path from the index holding `..`, `\` or a leading `/` names no file | VERIFIED | the type's own guidance; the importer refuses such a path (zip-slip class) |
| Limits: ≤ 512 files and 256 MB per canvas, ≤ 40 pages, ≤ 200 notes, board `w`/`h` 40–8000 | VERIFIED | the type's own guidance |
| Selections are addressed `"<File>.dc.html#<tid>:<path>"`, numbered over the `<x-dc>` fragment | VERIFIED | the type's own guidance (relevant only if an adapter ever maps a selection back to a node) |

## The samples

- `export-sample/canvas.json` — **derived** from `docs/user-stories/template-apps/canvas/project/canvas.json`:
  only the `overview` and `hello-world` pages, their boards, `order`
  entries and notes are kept; every other key and the serialisation are unchanged.
- `export-sample/HelloWorldHome.dc.html` — **authored** by the repository's generator and read
  back byte-identical from the published canvas; copied unchanged.
