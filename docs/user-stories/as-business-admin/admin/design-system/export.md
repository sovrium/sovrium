# Design System Export

> **Feature Area**: Native Admin Dashboard — the app's design system, projected for tools and for agents
> **Schema**: `src/domain/models/api/admin/design-system/design-system.ts` (DTCG response contract), `src/domain/models/app/design/` (the source key)
> **E2E Specs**: `specs/admin/design-system/export.spec.ts`
> **Decision**: DEC-086 (the `design` key), ADR-022 A2

---

## Overview

`design` gave the app a design system in config. This gives it a form an agent can be **handed**.

One generator, `buildDesignSystem(app)`, is the sole source for three projections. That is the load-bearing choice: three surfaces reading one generator cannot disagree about what the design system IS, whereas three independent readers of `app.design` drift the first time one of them is edited.

| Surface                             | Contract                                                                |
| ----------------------------------- | ----------------------------------------------------------------------- |
| `GET /api/admin/design-system.json` | W3C **DTCG 2025.10** token document; Sovrium guidance in `$extensions`  |
| `GET /api/admin/design-system.md`   | **llms.txt-shaped** brief, written to be pasted into an agent's context |
| `sovrium design-system`             | The same generator, offline — see `US-CLI-DESIGN-SYSTEM`                |

### The format is DTCG 2025.10

**DTCG 2025.10 defines a colour `$value` as an OBJECT** — `{colorSpace, components, alpha?, hex?}` — not the bare `"#6b7f5e"` string most in-house token files use, which looks like DTCG and fails every conformant consumer. Same for `dimension` and `duration`: `{value, unit}` objects with closed unit sets (`px|rem`, `ms|s`). Token and group names MUST NOT contain `$`, `{`, `}` or `.`.

`hex` is populated whenever the authored value was hexadecimal, which is what makes round-trip fidelity assertable in a standard field rather than a Sovrium invention.

### What is deliberately NOT in the token tree

DTCG's structured types cannot represent an arbitrary CSS string, and bending one to fit is worse than omitting it — a malformed `dimension` or `shadow` is a lie a conformant tool will act on. So anything without a faithful DTCG home rides in `$extensions` with its raw text intact:

| Case                                            | Why it has no DTCG home                                                                                                                                                                                            | Where it goes                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `shadows.md: '0 4px 6px -1px rgb(0 0 0 / 0.1)'` | DTCG `shadow` requires a decomposed `{color, offsetX, offsetY, blur, spread}`; parsing arbitrary `box-shadow` back into five parts is unreliable exactly where it matters (multi-layer, `inset`, colour functions) | `$extensions…unmappable` — the tree has **no** `shadow` group |
| `spacing.fluid: 'clamp(1rem, 2vw, 3rem)'`       | DTCG dimension is one number and one unit                                                                                                                                                                          | `$extensions…unmappable`                                      |
| `typeScale.families.body.lineHeight: '1.9'`     | It is **inert** — see below                                                                                                                                                                                        | `$extensions…inert`                                           |
| `motion.easings.stepped: 'ease-in-out'`         | A CSS keyword has no four-number form, so DTCG's `cubicBezier` cannot carry it; translating it would be an interpretation, not a projection. A `cubic-bezier(…)` is published in the `easing` token group          | `$extensions…unmappable` (`API-ADMIN-DESIGN-SYSTEM-014`)      |

### What `motion` declares is never lost

`design.motion` holds two ladders among others, `durations` and `easings`, and both reach the document. A `cubic-bezier(x1, y1, x2, y2)` maps exactly onto DTCG's four-number `cubicBezier`, so a curve that parses is published in the `easing` token group; a curve DTCG cannot carry is recorded under `unmappable`, at its config path, with its raw text intact. A promoted curve is **not** also listed there (`API-ADMIN-DESIGN-SYSTEM-014`, `-016`). An author who declares a value can therefore always tell "Sovrium applied it" from "Sovrium could not express it".

**When a value moves between two published locations, the specs asserting its old home are part of the move.**

### The export publishes only the families the runtime ships

The inherited `font` group is `sans` and `mono`, the two families the runtime serves (`API-ADMIN-DESIGN-SYSTEM-013`). A discarded VALUE stays out of the tree (`-006`), and so does a FAMILY the app cannot serve: an agent handed a document naming one would set headings in a face that never loads, and would be right to, because the file said so.

### How the inert fields are represented, and why

`design.typeScale.families.*.lineHeight` reaches nothing; `size` and `weights` reach nothing either (DEC-086). **An agent handed this file will obey it**, so a value the renderer discards must never appear as a live token. Three representations were considered:

- **Emit as a live token** — refused outright; it is the failure this export exists to prevent.
- **`$deprecated: '<explanation>'`** — DTCG does define this and a conformant consumer understands it, but "deprecated" means _this worked and is going away_. These never worked. It would be standard-conformant and semantically false, and the token would still sit in the tree for a naive consumer to emit.
- **Omit from the tree AND record under `$extensions…inert`** — **chosen.** The tree then holds only what actually ships, so nothing can act on a phantom; and the author's declaration is not silently swallowed — they can see Sovrium received it and did nothing with it, which is the fact they need in order to stop maintaining it. Each entry carries `path`, `declared` and a required `reason`.

### The confidentiality bound

The projection reads `design.*` and nothing else. It never resolves an `app.env[]` **value**: `app.env[]` declares variable NAMES, and resolving one here would re-implement `/_admin/env` without A1's redaction condition — which A1 itself defines as an unauthorised surface. It carries no table data either. A design system describes how an app looks, not what is in it — and this file is meant to be pasted into a shared context window.

`.strict()` on every response object is part of that bound rather than tidiness: an implementer cannot smuggle an extra field into the payload without the contract rejecting it first.

### One deliberate deviation from llms.txt

llms.txt specifies H2 sections containing "file lists" of URL links. This export is not a directory — it is the content itself. It takes the llms.txt **shape** (H1, blockquote summary, flat H2 sections, high density, no chrome) and not its link semantics.

---

## US-ADMIN-DESIGN-SYSTEM-EXPORT: The Design System, Projected for Tools and for Agents

**As a** Sovrium operator or an agent building on an operator's behalf,
**I want to** fetch the running app's design system as a standard token document and as a readable brief,
**so that** "build me a pricing page for this app" produces something on-brand on the first attempt — because the rules were handed over rather than guessed.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                   | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ADMIN-DESIGN-SYSTEM-001        | An app declaring NO design at all still exports a complete inherited system (`background`/`foreground` present)                                                                                                                             | ✅     |
| API-ADMIN-DESIGN-SYSTEM-002        | A palette-only design is read, exporting the declared accent                                                                                                                                                                                | ✅     |
| API-ADMIN-DESIGN-SYSTEM-003        | Values are DTCG 2025.10 shapes (object colour, `{value,unit}` dimension), and names carry no `$`/`{`/`}`/`.`                                                                                                                                | ✅     |
| API-ADMIN-DESIGN-SYSTEM-004        | A declared token value round-trips into the export verbatim                                                                                                                                                                                 | ✅     |
| API-ADMIN-DESIGN-SYSTEM-005        | Principles, voice, colour roles and component guidance ride in the reverse-domain `$extensions` key                                                                                                                                         | ✅     |
| API-ADMIN-DESIGN-SYSTEM-006        | Inert and unmappable values stay OUT of the token tree and are recorded with a reason                                                                                                                                                       | ✅     |
| API-ADMIN-DESIGN-SYSTEM-007        | Neither projection contains an env VALUE or any table data                                                                                                                                                                                  | ✅     |
| API-ADMIN-DESIGN-SYSTEM-008        | An admin gets 200; anonymous and member callers get 404, never 403                                                                                                                                                                          | ✅     |
| API-ADMIN-DESIGN-SYSTEM-009        | No `POST`/`PUT`/`PATCH` on either path: A2 forbids export-then-reimport                                                                                                                                                                     | ✅     |
| API-ADMIN-DESIGN-SYSTEM-010        | The markdown export is llms.txt-shaped: one H1, a blockquote, flat H2s, no chrome                                                                                                                                                           | ✅     |
| API-ADMIN-DESIGN-SYSTEM-011        | The markdown carries the voice layer and the token values an agent must obey                                                                                                                                                                | ✅     |
| API-ADMIN-DESIGN-SYSTEM-012        | The markdown renders the zone map (pattern, zone, per-field voice override) as the JSON does                                                                                                                                                | ✅     |
| API-ADMIN-DESIGN-SYSTEM-013        | For an app declaring no font, the font group is only the families the runtime ships (`sans` and `mono`, no inherited `serif`) in both projections; a family the app declares is published as declared                                       | ✅     |
| API-ADMIN-DESIGN-SYSTEM-014        | Both halves of `animations` reach their own homes, and the curve DTCG cannot express is still recorded                                                                                                                                      | ✅     |
| API-ADMIN-DESIGN-SYSTEM-REGRESSION | An admin can export the design system as DTCG JSON and as an agent brief                                                                                                                                                                    | ✅     |
| API-ADMIN-DESIGN-SYSTEM-015        | The elevation ramp the app SHIPS is published, each step marked with whether the operator chose it                                                                                                                                          | ✅     |
| API-ADMIN-DESIGN-SYSTEM-016        | A parseable easing curve is promoted into a DTCG `cubicBezier` group; an unparseable one stays unmappable                                                                                                                                   | ✅     |
| API-ADMIN-DESIGN-SYSTEM-017        | The component catalogue is published, each refused type carrying its own reason                                                                                                                                                             | ✅     |
| API-ADMIN-DESIGN-SYSTEM-018        | The markdown brief projects the shadow, motion and catalogue sections the document carries                                                                                                                                                  | ✅     |
| API-ADMIN-DESIGN-SYSTEM-019        | The fixture rows carry a number, a boolean and a three-way option, and the grid reaches an empty state                                                                                                                                      | ✅     |
| API-ADMIN-DESIGN-SYSTEM-020        | The fixture is deep enough to page through, honours the page window a bound grid sends, and carries the columns the boards draw                                                                                                             | ✅     |
| API-ADMIN-DESIGN-SYSTEM-021        | The same fixture is reachable under a bound table name, over a path that accepts no write                                                                                                                                                   | ✅     |
| API-ADMIN-DESIGN-SYSTEM-022        | Every fixture row carries a place a map can pin, and every row but the roots names the row it nests under, three levels deep and without a loop                                                                                             | ✅     |
| API-ADMIN-DESIGN-SYSTEM-023        | A fixture graph of people, teams and projects is served beside the rows, every edge naming two of its nodes, the same on every read, and to no anonymous caller                                                                             | ✅     |
| API-ADMIN-DESIGN-SYSTEM-024        | `?mode=dark` answers the dark token document in the same shape; `?mode=light` is the unchanged document; an unknown mode is a 400; the flat dark rows mark a colour as chosen by the operator unless its dark value is the platform default | ✅     |
| API-ADMIN-DESIGN-SYSTEM-025        | Declared dark colours reach the dark document and are no longer recorded as unmappable                                                                                                                                                      | ✅     |
| API-ADMIN-DESIGN-SYSTEM-026        | An admin downloads the bundle as a zip, its light tokens equal by value to the JSON export; anonymous and non-admin callers get the same 404 on the zip, the manifest, the per-file read and the stylesheet, never 403                      | ✅     |
| API-ADMIN-DESIGN-SYSTEM-027        | The bundle manifest read answers exactly the `manifest.json` inside the zip, every listed file present with its size and digest                                                                                                             | ✅     |
| API-ADMIN-DESIGN-SYSTEM-028        | The per-file read answers a listed text file byte for byte, and answers the same 404 for a binary file, a climbing path and a typo                                                                                                          | ✅     |
| API-ADMIN-DESIGN-SYSTEM-029        | The stylesheet read answers the bundle's theme CSS, with `:root` and `.dark` blocks                                                                                                                                                         | ✅     |
| API-ADMIN-DESIGN-SYSTEM-030        | No write verb is answered on any bundle path                                                                                                                                                                                                | ✅     |
| API-ADMIN-DESIGN-SYSTEM-031        | Every bundle spells its token files one way: the zip's `tokens/*.tokens.json` are byte-identical to the CLI bundle's for the same config                                                                                                    | ✅     |
| API-ADMIN-DESIGN-SYSTEM-032        | Each fetch of the zip, the bundle manifest and the stylesheet writes exactly one design read event; a per-file read writes none                                                                                                             | ✅     |
| API-ADMIN-DESIGN-SYSTEM-033        | The markdown brief gives every colour role its light and its dark value side by side, one row per role                                                                                                                                      | ✅     |
| API-ADMIN-DESIGN-SYSTEM-034        | The zip and the bundle manifest carry the pages only when asked with ?pages=true, answer the bundle alone without it, and refuse an unknown value with a 400                                                                                | ✅     |
| API-ADMIN-DESIGN-SYSTEM-035        | A query parameter the JSON export or the per-file read does not declare is ignored: the same bytes are answered, never a 400                                                                                                                | ✅     |

### The pages lens (`-034`)

The CLI bundle carries the app's pages with `--pages` (`US-CLI-DESIGN-SYSTEM-PAGES-EXPORT`), and ADR-022 A13 clause (a) lets the admin bundle carry them too — **only on request**, as a lens on the same bundle, the way `?mode=dark` is a lens on the token document. `GET /api/admin/design-system.zip?pages=true` and `GET /api/admin/design-system/bundle?pages=true` add the `pages/` files and their page adapters, each listed with the `page` or `adapter` role; without the parameter neither carries them. Any other value is a 400 naming the one accepted, rather than a guess at what the caller meant. The pages carry the structure of the app's pages — their paths, their copy, and the names of the tables, fields and roles their bindings reference — which is why they are never on by default.

### The specimen fixture, reachable two ways

The console draws its data types over one fixture the platform ships: **thirty rows** with a `category` option set (so `kanban` can group into swimlanes and colour its cards), a `description`, the numeric columns `share` / `views` / `size` that the format row renders as a percentage, a compact count and a byte size, **times of day** so the `calendar` week and day views have an hour to place an event at, and a **record number** for the list's `#1042` rows.

**What `total` means once the rows page.** The `rows` cap applies first and the page window selects from what survives it, so `total` is the size of the capped fixture rather than the length of the page. `?rows=0` answers zero rows above a total of zero — the empty state — while `?page=1&limit=10` answers ten rows above a total of thirty, which is what lets a pager say `1–10 of 30` truthfully. The `kpi` specimen reads that same `total`.

**Why two transports.** `record-picker` binds `dataSource.table` and has no system arm; `comments` binds `table` plus `recordId`. Neither can be pointed at a read endpoint, so the fixture is reachable under a reserved table name as well, over one constant. The endpoint is not replaced by it, because the empty state does not survive the move: `paginationSchema` floors a page's `limit` at one row and the request guard beside it answers `limit=0` with a 400, so a bound table can serve rows but never _no_ rows above a tally that agrees with them.

**`-019` floors distinguishability rather than counting rows**: every rendering is distinguishable, the fixture is identical on every instance, and the three first rows stay at the head, so growth is append-only.

### The fixture carries a place, a parent and a graph (`-022`, `-023`)

A `map` needs a place, a `tree` needs a parent, and a `graph` or a `matrix` reads two collections that name each other rather than one list of rows. The fixture carries each of them, and is the platform's own content (no operator data, no table, the same on every instance):

- **A place on every row.** `location`, written `lat,lng` as text — the form a map already reads from a text value — with a finite latitude between -90 and 90 and a longitude between -180 and 180. The places are cities spread far enough apart that no two rows share a pin (`-022`).
- **A parent on most rows.** `parentId`, the `id` of the row a row nests under. The first row of each category — Ada Lovelace (Discovery), Grace Hopper (Delivery) and Alan Turing (Support) — is a root and carries no `parentId`; every other row names another row, never itself, so the rows form a forest at least three levels deep with no loop (`-022`). The row stays an open record of strings, numbers and booleans, so neither key changes the rows' contract; the response's description names them.
- **A graph beside the rows.** `GET /api/admin/design-system/specimen-graph` answers `{ nodes, edges }` (`specimenGraphResponseSchema`). The six first specimen people are `person` nodes (their category as `family`, their role as `detail`, and between them all three states — `active`, `paused`, `disabled`); the three categories are `team` nodes ranked by `level`; each team owns one `project` — Intake funnel (Discovery), Billing exports (Delivery) and Replay decoder (Support). A `member` edge joins each person to their team, an `owns` edge each team to its project, and an `access` edge each person to the project they act on, its `ops` written in the letters `RCUDWAI`. Every edge names two nodes of the same body, two reads answer the same graph, and an anonymous caller is answered 404, as the rows are (`-023`). It is a sibling path rather than a `?shape=` of the rows because one path answering two unrelated bodies could only be published as a union nobody can tell apart from the request.

The four console type pages bind the rows through the reserved specimen table (`map`, `tree`) and the graph through a read endpoint (`graph`, `matrix`), with keys those types have.

### Shadows, easing and provenance

The extension is `.strict()` and the document root is `.strict()`, so every key is part of a public contract.

**1. `shadows` is in the EXTENSION.** A DTCG `shadow` needs a decomposed `{color, offsetX, offsetY, blur, spread}` and three of the five inherited steps are two-layer, so the token tree emits no `shadow` group and a declared shadow still appears under `unmappable` at its config path (`ADMIN-DESIGN-SYSTEM-015`). The extension is not a DTCG mapping — it is the reverse-domain escape hatch — so a structured ramp there says nothing about the tree. A consumer cannot assume the extension carries only guidance prose.

**2. `easing` is a first-class DTCG `cubicBezier` GROUP.** A `box-shadow` has no faithful DTCG form; `cubic-bezier(x1, y1, x2, y2)` maps exactly onto DTCG's four-number value. Only curves that PARSE are published there: a declared `ease-in-out` is a CSS keyword the four-number array cannot carry, so it stays in `unmappable`. Translating a keyword to its bezier equivalent would be an interpretation, not a projection. The group is `.optional()` where every sibling group is required: absence encodes a document with no parseable curve.

**3. The exported values are the MERGE, with provenance.** Foundations draws `{ ...INHERITED, ...declared }`, and an export that disagreed with the surface would document a different system than the console does. But an agent handed five shadows cannot tell the one that was decided from the four the platform supplied, so it would preserve defaults as if they were intentional. Each value therefore carries `provenance: 'declared' | 'inherited'`, and `-015` asserts both values actually appear.

### Dark mode and the bundle (`-024` to `-030`)

**Dark mode is a query, not a shape change.** The document describes one colour mode, and tools read it as it is. So `?mode=dark` answers a second document of the **same shape** — every group, every token name, the extension — with the colour group holding what the app paints under `.dark`: the operator's `design.darkColors` over the inherited dark palette. `?mode=light` and no parameter answer the same bytes (`-024`). An unknown mode is a 400 naming the two accepted values; read as light, it would hand a caller the wrong document with no way to tell.

**`darkColors` are carried by the dark document and are not listed in `unmappable`** (`-025`): listing them there would tell an author their dark palette is thrown away while the export uses it.

**The bundle is the CLI's `--format bundle`, served** (`US-CLI-DESIGN-SYSTEM-BUNDLE`). Four reads, all admin-tier, all read-only:

| Surface                                                | Answers                                                           |
| ------------------------------------------------------ | ----------------------------------------------------------------- |
| `GET /api/admin/design-system.zip`                     | The whole bundle as one zip                                       |
| `GET /api/admin/design-system/bundle`                  | The bundle's `manifest.json` (`designSystemBundleManifestSchema`) |
| `GET /api/admin/design-system/bundle/file?path=<path>` | One TEXT file of the bundle, byte for byte                        |
| `GET /api/admin/design-system.css`                     | The bundle's `css/theme.css`                                      |

The manifest read is the zip's own `manifest.json`, not a second description of it (`-027`), so an assistant reading the bundle file by file and a tool downloading the zip are handed one bundle. The per-file read answers text only: a font is in the zip, and base64 in a text body is a payload no reader can use. A binary path, a path that climbs out with `..`, and a path the manifest does not list all get the **same** 404 (`-028`), so the read cannot be used to probe the filesystem or to learn which binary files exist.

**The public share link serves the same zip.** A share link hands the design system to someone without an account; its `.zip` is the bundle an admin downloads, under the share's own conditions — see `US-ADMIN-DESIGN-SYSTEM-SHARE`.

**The dark rows say who chose each dark colour** (`-024`). Behind `?flat=1&mode=dark`, a colour row is `overridden` when its dark value comes from the operator's own config — a `design.darkColors` value, or a light brand colour the dark cascade keeps — and `inherited` when the platform's dark default paints it. A light `background` the platform repaints in dark is therefore inherited in the dark rows, while a light `primary` kept in dark and a `muted` declared only in `darkColors` are both the operator's. Reading the light keys instead would credit the operator with a dark colour they never chose, and miss the one they did.

**One spelling of the tokens, whatever surface hands the bundle over** (`-031`). The CLI's bundle, the admin zip and the share zip write `tokens/*.tokens.json` indented, so a bundle is the same artefact — the same SHA-256 per file — whichever surface produced it, and a tool that verifies a bundle against one it holds never sees a difference that is only whitespace. The zip deflates its entries, so the indentation costs nothing on the wire. The standalone `GET /api/admin/design-system.json` answers compact JSON: it is a document read, not a bundle file, so the zip's light tokens are equal to it **by value**, not byte for byte (`-026`).

**What a bundle read writes to the audit log** (`-032`). Fetching the zip, reading the manifest and reading the stylesheet each write exactly one `config.design.queried` event naming the caller, as the two exports do: each is a whole-design-system handover. A per-file read writes **none** — over HTTP and over MCP alike. It is how an assistant walks a bundle it has already been handed through the manifest read, so auditing it would write one row per file of a handover already recorded, and bury the events an operator reads the trail for. The share zip and the `.json` and `.md` exports write events of their own.

### Implementation References

- **Generator**: `buildDesignSystem(app)` in `src/domain/models/app/design/design-system-service.ts` — the sole source for all three projections.
- **Contract**: `src/domain/models/api/admin/design-system/design-system.ts`, barrel-exported from `src/domain/models/api/admin/index.ts` the way the sibling `env/` and `config/` modules are.
- **Auth**: both paths mount behind `requireAdminTier` in `api-routes.ts`, beside `/api/admin/env` and `/api/admin/config/schema`.
- **The two projections carry the same guidance.** `projectGuidance` emits `zones` into `$extensions`, and `renderDesignSystemMarkdown` draws them as a flat H2 section after `toneSection`. `-012` holds the parity.
- **The markdown is the projection an AGENT is handed.** An agent that never learns `/docs/*` is the documentation zone, with its own voice override, writes the same copy across an app that deliberately speaks in two registers. The zone map is not a completeness nicety; it is the half of the voice rules that says WHERE.
- **The 404 spec needs its positive control.** A 404 for "no such route" is byte-identical to a 404 for "you may not have this" — that indistinguishability is the entire point of the anti-enumeration rule, and it means the refusal assertions pass trivially against a server that never mounted the route. `API-ADMIN-DESIGN-SYSTEM-008` therefore asserts an admin gets **200** on the same paths first.

---

## Coverage Summary

| User Story                    | Title                                                 | Spec Count | Status |
| ----------------------------- | ----------------------------------------------------- | ---------- | ------ |
| US-ADMIN-DESIGN-SYSTEM-EXPORT | The Design System, Projected for Tools and for Agents | 36         | ✅     |
| **Total**                     |                                                       | **36**     |        |
