# ADR 059: Page Weight — Preload Each Island's Closure, Narrow the Stylesheet by Attribution

**Status**: Accepted. Amended by Amendments 1 to 3 below; A2 is withdrawn.
**Date**: 2026-11-02
**Decision Makers**: Founder + Architecture Review
**Related**: DEC-1090, DEC-1269, DEC-1270 (`docs/user-stories/decisions.md`) · GitHub sovrium/sovrium #660 · RED spec `ADMIN-ECO-PAGE-WEIGHT-007` (`specs/ecoconception/default-render-page-weight.spec.ts`) · [ADR 023](./023-performance-first-default-ecoconception-opt-in.md) · `src/presentation/render/page/island-preload-links.tsx` · `src/infrastructure/assets/island-preload-manifest.ts` · `src/infrastructure/assets/island-reach.ts` · `src/infrastructure/css/compiler.ts` · `scripts/lib/css-attribution.ts` · `scripts/drift/check-island-payload-budget.ts` · `scripts/drift/check-performance-budget.ts`

> **Numbering.** DEC-1090 and the programme plan call this "ADR-057". Numbers 057 (native simple
> electronic signature) and 058 (accessibility standard) were already claimed on unmerged branches
> when this was written, so it takes 059. The content is the one DEC-1090 asked for.

---

## Context

The report (#660): a page with two islands, a `navigation-menu` and a `dropdown-menu`, fetched
87 island chunks (560 KB) and a 329 KB stylesheet on 0.45.0. The manual says "only the active
island ships" and "no megabyte static stylesheet".

### Measured on this tree (2026-11-02, from the production build, no server booted)

Islands: `buildRuntimeAssets` (the builder `Island Payload Budget` and `build:binary` use),
minified, walked with the gate's own `collectEagerClosure` / `collectLazyRoots`.

| Quantity                                            | Value                                                             |
| --------------------------------------------------- | ----------------------------------------------------------------- |
| Island chunks built (whole catalogue)               | **318** files, 4,115,476 B                                        |
| Eager closure of `island-entry.js`                  | **9** chunks, 286,776 B (258.8 KB code + 21.3 KB Bun chunk graph) |
| Lazy island roots                                   | 94                                                                |
| `nav-menu-island` static closure                    | 44 chunks; **41 beyond the eager closure, 155,469 B**             |
| `menu-island` (`dropdown-menu`) static closure      | 73 chunks; **70 beyond the eager closure, 261,166 B**             |
| **Two-island page: union of entry + both closures** | **85 modules, 577,235 B**                                         |
| Per-island closure size (chunks)                    | max 128 (`data-table-island`), median 14, min 2                   |

The 85 / 577 KB matches the reporter's 87 / 560 KB. **The loader is already page-scoped**: the
page fetches only the two island chunks it names. The count is Bun's chunk fan-out: `splitting:
true` with no manual chunking emits one chunk per distinct set of importers, so Base UI,
`@base-ui/utils`, floating-ui, tailwind-merge and React spread across dozens of files. Those
files are found only as each module evaluates (no `modulepreload` outside the islands
`island-preload-manifest.ts` covers), so the count is also the depth of an import waterfall.

Stylesheet: `compileCSSRaw` on the decoded app, from source, with the engine's own source CSS.

| Quantity                                                  | Value                                                                                                                                                                      |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two-island app, fresh compile (today's candidate set)     | **274,244 B**                                                                                                                                                              |
| Text-only app, fresh compile                              | 246,109 B                                                                                                                                                                  |
| Generic compile (no app, the pre-compiled file's content) | **378,831 B**                                                                                                                                                              |
| `CORE_CSS_CANDIDATES` (`CSS Attribution Census`)          | 2,804 of 3,781 kept candidates (74%) attributed to **no** component type; 268,445 B for core alone                                                                         |
| DEC-1090 estimates, same method, 2026-10-28               | 128,362 B for the classes the rendered page carries plus the two types' groups; 93,181 B with no candidate (preflight, theme variables, typeset, animation, shadcn layers) |

**And the two-island app is not served its fresh compile.** It declares no theme and authors no
class beyond the built-in set, so `canServePrecompiledFile(app)` is `true` and
`acceptsPrecompiledStamp` accepts the **generic** pre-compiled file, whose contract is the whole
built-in set: 378,831 B from source today (the 329 KB of 0.45.0). Narrowing candidates changes
nothing on that path unless the generic stamp is narrowed or retired in the same change.

### Constraints

- **ADR 023 / the ecoconception rule**: performance-first is the default and is what this fixes;
  no `app.eco.*` key, no `ECO_*` variable is needed for it.
- **The compile key and the pre-compiled stamp are pure functions of the config.** One cached
  stylesheet per app.
- **Rule S2/S4**: record content never becomes Tailwind input.
- **Rule E6**: a failure in the new machinery is logged with its cause and falls back to the larger
  output, never to missing styles or an unmounted island.

## Options

|        | Option                                                                                                                                                                                 | Effect on the count | Effect on bytes                                                          | Verdict                                                                  |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| **A1** | Preload each island's static closure: `<link rel="modulepreload">` for the entry's closure and the union of the closures of the island types the page renders                          | none (85 stays 85)  | none; removes the waterfall                                              | **now**                                                                  |
| **A2** | One shared vendor module for third-party code (React, React DOM, Base UI, floating-ui, tailwind-merge), mapped by one import map                                                       | 85 → about a dozen  | small loss (vendor carries the union of names islands import)            | **separate, measured, gated step**                                       |
| A3     | Per-island unsplit bundles                                                                                                                                                             | 85 → 3              | duplicates React and Base UI into every island; loses cross-page caching | rejected                                                                 |
| A4     | Post-build chunk merger                                                                                                                                                                | lower               | rewrites Bun's output and the hashes the manifest trusts                 | rejected                                                                 |
| **B1** | Config-only attribution: re-attribute hub-only and design-recipe files to the component types that draw them, so `CORE` shrinks; narrow or retire the generic stamp in the same change | —                   | 274 KB → toward ~130 KB for this page                                    | **now**                                                                  |
| B2     | Render-harvested CSS: derive candidates from the rendered HTML                                                                                                                         | —                   | lowest                                                                   | rejected                                                                 |
| B3     | Per-page stylesheets                                                                                                                                                                   | —                   | lower                                                                    | rejected (a cache entry per page; key stops being a function of the app) |
| —      | Do nothing beyond A1                                                                                                                                                                   | stays ~85           | unchanged                                                                | rejected as the end state                                                |

## Decision

**A1 and B1 now. A2 as a separately gated, measured step. B2 and unsplit bundles rejected.**

### D1 — Preload the page's island closures (A1)

> **Amended by [Amendment 1](#amendment-1-2026-11-04--d1-narrowed-to-a-measured-set-a2-withdrawn)** (2026-11-04): the full-closure preload does not ship (islands mount about
> three times later on HTTP/1.1, the default transport); only the entry's eager closure plus each
> rendered island's own chunk may ship, under a bar measured on both protocols.

The build-time island manifest grows from two island types to **every** island type → its full
static chunk closure. The closure is resolved through `island-reach.ts`'s registry scan
(type → loader → `import("./…")`), never by chunk name (`ai-chat-island` emits
`index-<hash>.js`). The head emits `<link rel="modulepreload">` for the entry's closure and the
union of the closures of the island types the page renders, through the existing
`IslandPreloadLinks`. Hrefs come from the build manifest only, never from config or request data.

This flattens the waterfall: every module is discovered at HTML-parse time. It does not reduce
the count. The latency gain depends on the transport: HTTP/1.1 from `Bun.serve` queues at about
six connections per origin, while an h2 proxy multiplexes. The implementation measures both
before claiming a number.

### D2 — The head-bytes exception, recorded

> **Amended by [Amendment 1](#amendment-1-2026-11-04--d1-narrowed-to-a-measured-set-a2-withdrawn)**: the figures below describe the rejected full-closure shape.

The page manifest's rule is "no head bytes a spec does not need". D1 breaks it on purpose. For
the two-island page the links are **85 tags, 6,450 B raw** (76 B each; they compress well).
DEC-1090's "~4 KB" was an estimate and the measured figure supersedes it. Accepted: one
`modulepreload` per module the page imports anyway, scoped to the island types the page renders.
A page with no island emits none. A2, once landed, cuts the list to a few links.

### D3 — Narrow the stylesheet by attribution (B1)

`scripts/lib/css-attribution.ts` sends to `CORE` every class held by a file no component type
reaches, scanning whole files (comments included) and stopping at five hubs. B1 re-attributes the
hub-only and design-recipe files to the types that actually draw them. The engine-drawn pages
(not found, error, default home) stay core. Granularity stays **per app**: one cached stylesheet,
one compile key, both pure functions of the config. Candidates may be refined per node or per
variant, **from the config only**.

**The generic pre-compiled stamp is narrowed or retired in the same change.** Otherwise a
zero-theme app keeps being served the whole built-in set (378,831 B today) and B1 reaches nobody
on the path #660 measured. Either the generic file is built from `CORE` only (and an app whose
types need a group compiles), or `canServePrecompiledFile` stops accepting the generic stamp for
an app with component types and the file stays a test-harness speed-up for the empty app.

### D4 — Never derive candidates from rendered output (B2 rejected)

1. The compile key and the pre-compiled stamp are pure functions of the config; a stylesheet URL
   that depends on the render it styles breaks both.
2. A boot render cannot see data-bound, role-gated, locale or `dataSource` pages, so a later viewer
   would get unstyled markup. Dynamic class builders exist.
3. **S2/S4 exposure**: record content feeding Tailwind candidates lets an arbitrary value such as
   `bg-[url(…)]` make the stylesheet fetch an attacker's URL.
4. **Cost DoS**: every distinct candidate set is a new compile, so any visitor who controls record
   content controls the server's compile rate.

### D5 — Unsplit per-island bundles rejected

> **Amended by [Amendment 1](#amendment-1-2026-11-04--d1-narrowed-to-a-measured-set-a2-withdrawn)**: D5 stands, but A2 is withdrawn; the first-party chunk fan-out gets its own
> measured decision.

They trade the request count for duplicated bytes: React, React DOM and Base UI would ship once
per island, the eager closure would stop being shared across pages, and a two-island page would
download both copies. The count problem is solved by A2 without that duplication.

### D6 — Failure is open, and loud (E6)

A manifest or candidate computation that fails logs its cause and falls back to the **larger**
output: no preload links (the waterfall returns, the islands still mount), or the whole `CORE`
set (more CSS, never less). Never missing styles, never an unmounted island. The import-map JSON
(A2) keeps going through `serializeJsonForScript`.

## A2 — conditions before it lands

> **Withdrawn by [Amendment 1](#amendment-1-2026-11-04--d1-narrowed-to-a-measured-set-a2-withdrawn)**: measured, A2 nearly triples the eager closure (792,184 B against the
> 265,000 B ceiling) or breaks the mount ceilings. These conditions stay as the bar any new design
> would still have to meet.

A2 is its own change with its own measurement. Each condition is a build assertion or a test,
not a review note:

1. **No `@/presentation` code in the vendor module.** The top-level-await cycle documented in
   `island-registry.ts` mounts nothing, silently, if first-party code crosses into it.
2. **A single React.** No React body outside the vendor; a second copy breaks hooks.
3. **Generated re-export union.** The vendor re-exports exactly the union of names islands import,
   generated from the build. Otherwise a one-island page pays all of Base UI. Each island is
   re-measured against `ISLAND_MOUNT_CEILINGS`.
4. **One import map**, holding the stable-entry and vendor entries, emitted before any module script
   in every mode (today `IslandImportMap` renders only for hashed prebuilt entries).
5. **`island-reach.ts` and `collectStaticClosure` learn the map**, or `sovrium build` exports a site
   without the vendor file. The embedded runtime assets and empty-chunk padding include it.
6. **The stale-chunk reload covers a vendor 404** after a deploy, as it covers an island chunk today.

## Gates first

The gates land before the code they hold. A drop is recorded by lowering the ceiling, never by
widening it.

- **`Island Payload Budget` owns a per-island closure chunk count**, measured on the minified
  production build with `collectEagerClosure`, frozen at today's values (`nav-menu-island` 44,
  `menu-island` 73, max 128) and **ratcheting down only**. Today the gate budgets bytes per island
  but no file count, which is why 85 requests passed it.
- **`Performance Budget Drift` owns a fresh-compiled stylesheet ceiling** for a fixed sample app
  (the two-island app of `ADMIN-ECO-PAGE-WEIGHT-007`), compiled with **the generic stamp
  bypassed**, so the ceiling measures what B1 changes rather than the pre-compiled file. Frozen at
  today's 274,244 B and lowered as B1 lands. "CSS weight" is today listed as outside that gate's
  scope.
- **`ADMIN-ECO-PAGE-WEIGHT-007` stays the behavioural check** (split by [Amendment 1](#amendment-1-2026-11-04--d1-narrowed-to-a-measured-set-a2-withdrawn): the stylesheet
  target stays, "≤ 12 requests" is dropped). Its two numbers (≤ 12 island module
  requests, < 160,000 B) were read on the source build (React development, unminified). **Before
  the spec turns GREEN they are re-derived from the production build**: ≤ 12 is reachable only
  with A2 (entry + vendor + two islands + genuinely lazy dependencies) and < 160,000 B only with
  B1 plus the generic-stamp change. A "requests per page" claim also counts the client runtime
  (`client-bundle.js`, `client-chunks/`), served outside `/assets/islands/`.

## Consequences

- **Positive**: the waterfall disappears now (D1); the stylesheet stops carrying the 74% of
  classes no type claims (D3); the gates make each drop permanent; A2 later cuts the request
  count without duplicating bytes.
- **Negative**: D1 adds about 6 KB of raw `<head>` to a two-island page until A2 lands. D3 makes
  the attribution scan more precise and so more brittle: a class drawn by a file the walk does
  not reach goes missing, which is why D6 fails toward `CORE`.
- **Risk**: medium for D3 (a missed class is a visible regression; the domain sweeps over
  `pages/*` and `theming` catch it), low for D1 (a wrong href only costs a wasted preload), high
  for A2 (dual React, top-level-await cycles), hence its conditions.
- **Out of scope**: the tabs island's props payload (#661, fixed separately); gzip/brotli transfer
  (the server sends no `content-encoding` today, and every budget here is on decoded bytes).

## Alternatives considered

See Options. A3 (unsplit bundles), A4 (chunk merger), B2 (render harvesting) and B3 (per-page
stylesheets) are rejected for the reasons in D4, D5 and the table. Doing nothing beyond the
preload leaves the count at ~85 and the stylesheet at 379 KB on the generic path.

---

## Amendment 1 (2026-11-04) — D1 narrowed to a measured set, A2 withdrawn

**Status: Accepted (product owner, 2026-11-04)**, recorded
as DEC-1269 and DEC-1270 (`docs/user-stories/decisions.md`); the founder may reopen them.
Amends D1, D2, D5, "A2 — conditions before it lands", "Gates first" and "Consequences". Everything
above stays the ruling of 2026-11-03 except where this section says otherwise.

Both levers were built and measured before this amendment, against the production builder
(`buildRuntimeAssets`). `Island Payload Budget` holds a frozen per-island chunk count, and `Performance
Budget Drift` holds the two-island stylesheet ceiling.

### What D1 measured

The full-closure preload as D1 wrote it: 85 `modulepreload` links (about 7 KB of head) on the
two-island page, the same 85 requests, 580,737 B. Chromium, 50 ms of added latency, median of 9:

| Reading                                                       | Without preloads | Full-closure preload |
| ------------------------------------------------------------- | ---------------- | -------------------- |
| HTTP/1.1, last island module arrives                          | 985 ms           | 915 ms               |
| HTTP/2, last island module arrives                            | 278 ms           | 159 ms               |
| HTTP/1.1, `DOMContentLoaded` (the first island mount follows) | about 280 ms     | about 920 ms         |

On HTTP/1.1 the 85 preloads queue on about six connections ahead of the body's deferred scripts,
so the islands mount about three times later. `fetchpriority="low"` and entry-first ordering did
not change that. HTTP/1.1 is what the binary serves by default: bare `Bun.serve`, with HTTP/2 only
where a proxy terminates TLS.

### What A2 measured

The two-island page, against a 265,000 B code ceiling on the eager closure:

| Shape                             | Modules | Page bytes | Eager closure (paid by every island page)                                         |
| --------------------------------- | ------- | ---------- | --------------------------------------------------------------------------------- |
| Today                             | 85      | 578,459 B  | 286,759 B                                                                         |
| One vendor module (A2 as written) | 38      | 875,847 B  | 792,184 B                                                                         |
| React tier + UI tier              | 39      | 860,167 B  | tooltip island mount 488 KB against its 118 KB ceiling; kanban worse on both axes |
| UI tier without Base UI           | 87      | —          | no count gain                                                                     |

The vendor file reaches 486 KB because namespace exports (`Menu` and its parts) defeat member
tree-shaking, so a one-island page pays the union of Base UI. And the requests A2 removes are not
the ones that remain: the floor is **first-party** shared chunks, 26 beyond the eager closure for
`menu-island` and 78 for `data-table-island`, which a vendor module never touches.

### 1. The full-closure preload does not ship

The performance-first default (ADR 023) is judged on the default deployment, and there a page
whose islands mount three times later is slower, whatever the last module's arrival time says.
D1's "low risk" held on HTTP/2 only.

- **No protocol gating.** In the usual HTTP/2 deployment a proxy terminates TLS and HTTP/2 and
  speaks HTTP/1.1 to Bun, so the server cannot see the visitor's protocol; a gate on it would
  almost never fire where HTTP/2 is real.
- **No knob.** Not a config key (transport is infrastructure, not the app: ADR 023), and not an
  environment variable (it would teach operators a setting for an interim state).

### 2. D1 may ship only as the narrowed set, under a measured bar

The set: the island entry's eager closure (9 chunks today, what the body's own script needs before
anything mounts) and **each rendered island's own chunk, not its closure** (two links on the
two-island page). It ships only if, measured as above (Chromium, 50 ms of added latency, median of 9) on HTTP/1.1 and on HTTP/2:

- on HTTP/1.1, `DOMContentLoaded` and the first island mount are no later than without preloads,
  within run-to-run noise, and the last island module arrives no later;
- on HTTP/2, the last island module arrives sooner than without preloads.

If the narrowed set fails that bar, nothing of D1 ships and this ADR records D1 as not shipped. D6
holds either way: a failed manifest read logs its cause and emits no links. D2's figures (85 tags,
6,450 B) describe the rejected shape; the narrowed set is about eleven links on the two-island page.
`ADMIN-ECO-PAGE-WEIGHT-008` follows what ships: rewritten to the narrowed contract if it ships,
withdrawn if nothing does.

### 3. The shared vendor module is withdrawn

A2 trades fewer requests for about 300 KB more on the two-island page and nearly three times the
code every island page pays before anything mounts (792,184 B against the 265,000 B ceiling), or,
split in tiers, it breaks the per-island mount ceilings. This ADR put weight beside requests, and
the ecoconception default does not buy a request count with bytes. A2 stays rejected unless a new
design passes this ADR's own gates unchanged: the eager-closure code ceiling and every entry of
`ISLAND_MOUNT_CEILINGS`. "A2 — conditions before it lands" is kept as the record of what such a
design would still have to meet.

D5 stands: per-island unsplit bundles stay rejected, because they duplicate React and Base UI. Its
last sentence ("the count problem is solved by A2") no longer holds; see point 5 below.

### 4. `ADMIN-ECO-PAGE-WEIGHT-007` is split by what each lever can reach

It keeps the stylesheet target (under 160,000 B compiled fresh, reached by D3/B1 and the
generic-stamp change) and the check that the page loads no other island's chunk. It drops
"≤ 12 island module requests": no measured architecture reaches it, and a target nothing can reach
is not a gate. The count is held where it can only go down, by `Island Payload Budget`'s frozen
per-island chunk counts; the waterfall those requests form is `-008`'s.

### 5. The first-party chunk fan-out gets its own decision

The fan-out is not accepted as permanent. The candidate lever is bundling each island family's
first-party shared modules into fewer chunks, **never duplicating React or Base UI**. It is opened
only with a prototype measured against both gates, count and bytes, the way A2 was, and decided in
its own ADR or amendment. Until then the frozen chunk counts keep it from growing.

### What changes in the text above

- **Decision** ("A2 as a separately gated, measured step"): A2 is withdrawn (point 3).
- **D1**: only the narrowed set may ship, under the bar of point 2.
- **D2**: the 85-tag exception describes the rejected shape; "A2, once landed, cuts the list" no
  longer applies.
- **D5**: stands; its remedy is point 5, not A2.
- **Gates first**, the `-007` bullet: superseded by point 4.
- **Consequences**: "A2 later cuts the request count" no longer holds, and D1's risk is no longer
  low on HTTP/1.1, which is why it ships only under a measured bar.

---

## Amendment 2 (2026-11-10) — the hosted form is a page feature

**Status: Accepted (architecture, 2026-11-10).** It applies D3 inside the latitude D3 gives
("candidates may be refined per node or per variant, from the config only") and adds one ceiling
to "Gates first". It changes no ruling above: granularity stays per app, the compile key stays a
function of the config, and a failure still falls toward the larger output (D6).

### What was wrong

The hosted form is not drawn through the page shell. The form renderer layer
(`src/infrastructure/layers/form-renderer-layer.ts`) and the form routes
(`src/presentation/api/forms/`) call `src/presentation/render/forms/` directly, and a page or a
dialog embeds a form through `form-ref-resolver.ts`, which the page shell imports. No component
type reached those declarations, so the attribution walk counted them as CORE roots, and CORE
took every class they drew: every question control, every screen, every state. An app with no
form compiled all of it. The two-island ceiling, whose sample app has no form, was paying for
the forms trains: 148 B of headroom on one branch after its first pass went 1,384 B over, 1,121 B
over on the other, each pulled back by rebuilding new controls on classes that were already in
CORE.

### The decision

1. **`page:forms` is a page-feature pseudo-type**, beside `page:consent`, `page:markdown`,
   `page:presence` and `page:signing`. The runtime declares it when the app's `forms` block is
   non-empty (`declaredFeatureCssTypes`, `src/infrastructure/css/feature-css-types.ts`): a hosted
   form is drawn on its own page, and a page or a dialog can embed one only by naming a form of
   that block, so an app with no `forms` never draws one. The `form` component group keeps its
   widening on the same condition (`resolveNativeFreeCandidates`).
2. **The feature's modules are read off the tree, not listed.** `FEATURE_DOORS`
   (`scripts/lib/css-attribution-tables.ts`) names the importers (`src/infrastructure/`,
   `src/presentation/api/forms/`) and the directory (`src/presentation/render/forms/`); every
   module of that directory an importer loads at run time is a door: a root of the `page:forms`
   walk and a CORE boundary. A module some presentation module outside the directory also loads
   is NOT a door (`form-table-field.ts`, `form-part-classes.ts`, `form-ref-readers.ts` today):
   it may be drawn on a page without a form, so it stays walkable and keeps the placement the walk
   gives it. The one hand-listed door is `form-ref-resolver.ts`, the shell's way into an embedded
   form, which acts only on a node naming a form. Derived, because each new question type, screen
   or route adds a door, and a door nobody listed would send its subtree back to CORE silently. A
   door row that finds no door throws.
3. **A second ceiling prices the hosted form.** `Performance Budget Drift` holds the fresh compile
   of the two-island sample plus one hosted form of two text questions
   (`HOSTED_FORM_SAMPLE_APP`, `scripts/lib/drift/stylesheet-ceilings.ts`) under the same two-sided
   512 B rule. Without it the move would only change who pays: `page:forms` would become the
   place every forms slice grows unseen. With it, a forms change moves the hosted-form number and
   leaves the two-island number alone, and a raise is a dated, legitimate edit rather than a
   design squeezed onto CORE classes.
4. **`bun run css:budget`** (`scripts/dev/css-budget.ts`) is the lane's view: both readings with
   their headroom, and every class whose placement changed against the merge base, the ones
   entering CORE first with the files that hold them.

### Measured (2026-11-10, `compileCSSRaw`, default design)

| App                                      | Before    | After     |
| ---------------------------------------- | --------- | --------- |
| Two-island sample (no form)              | 156,337 B | 148,741 B |
| Text only                                | 149,235 B | 141,639 B |
| `hello-world` template                   | 152,860 B | 145,237 B |
| Two-island sample plus one hosted form   | 172,122 B | 172,122 B |
| `airtable` template (whole built-in set) | 382,574 B | 382,574 B |

CORE went from 1,784 to 1,707 candidates. Every one of the 77 classes that left it sits in a
group naming `page:forms`, and no class lost a type it had before, so every app with `forms`
compiles a superset of its previous candidates (byte-equal for the sample and the templates
measured). The `airtable` template compiles the whole built-in set before and after: its
`onRowClick.component` names a record view that is not a template, so the declared-type walker
answers "all"; that is a separate defect, and the census now prints the size the runtime serves.

### What remains

The `page:forms` group is per app, not per question type: an app whose only form asks for an
email still compiles the ranking, scale and matrix controls. Attributing each question type to a
pseudo-type of its own, declared from the form's own fields, is the next lever; the hosted-form
ceiling's dated raises are the record of what waiting costs.

## Amendment 3 (2026-11-10) — the hosted form is split into parts

**Status: Accepted (architecture, 2026-11-10).** It takes the lever Amendment 2 left in "What
remains", inside the latitude D3 gives (candidates refined per node, from the config only), and
replaces Amendment 2's one hosted-form ceiling with two. Granularity stays per app, the compile key
stays a function of the config, and every unknown still falls toward the larger output (D6).

### What was wrong

An app with `forms` compiled every question control, layout and screen a hosted form can draw,
whatever its forms asked for, and on top of that the whole `form` component type (the crud-form
and auth-form islands), which Amendment 2 kept as a stand-in for the islands a hosted form mounts.
The hosted-form ceiling had 174 B of headroom with some thirty forms slices to come, and the
previous answer, staying under it by reusing classes that did not fit, had a measured cost: an NPS
row breaking 9 + 2 on a phone, unstyled one-question chrome. Meanwhile the one-question layout's
designed radio and the design select hydrate the `radio-group` and `select` islands, whose
checked and open styles a form-only app was never sent.

### The decision

1. **A feature may have PARTS** (`FEATURE_PARTS`, `scripts/lib/css-attribution-tables.ts`). For
   `page:forms`, a part's DOOR is a top-level declaration under `src/presentation/render/forms/`
   whose JSDoc carries `@cssPart form:<part>`: the declaration the renderer calls to draw that
   piece and nothing else (`ScaleInput`, `FormBodyOneQuestion`, `renderClosedFormPage`). The
   `page:forms` walk does not enter a door (`walkSymbols` gains `stopUnits`); each part walks
   from its own doors and stops at the others'. What a door alone reaches is the part's; a helper
   the base walk also reaches stays in a group naming `page:forms`, and a helper two parts share
   is served to either. The ten parts at landing: `form:closed`, `form:file`, `form:matrix`,
   `form:multi-step`, `form:one-question`, `form:ranking`, `form:rating`, `form:save-for-later`,
   `form:scale`, `form:signature`.
2. **Membership is derived, the doors are tagged in the code.** The generator reads the tags and
   throws when they differ from the `form:*` entries of `FEATURE_CSS_TYPES` (a part the runtime
   declares whose door finds nothing, or the reverse), when a door declares nothing, and when the
   form walk no longer reaches a door (a stale tag). An untagged piece stays in the base group:
   more CSS, never less.
3. **The runtime declares a part from the form config** (`declaredFormCssParts`,
   `src/infrastructure/css/form-css-parts.ts`): one trigger per part in `FORM_PART_TRIGGERS`,
   reading the form's settings (`layout`, `availability`, `saveAndResume`) or its fields (the
   shape keys through the domain's `scaleOf` / `matrixOf` / `isRanking`, a `rating` or attachment
   column, a `signature` field). A table field whose column the config does not hold declares
   every part. A unit test fails when `FEATURE_CSS_TYPES` lists a part with no trigger, and a
   resolver test (`form-field-resolver.test.ts`) resolves every column type and standalone input
   type through the real resolver and fails when a field drawn through a door is not declared.
4. **A hosted form's islands are read off its markup.** The `data-island="…"` keys the units a
   feature or part walk reached name are walked with it (a computed key under the feature's tree
   throws). The `form` component type is no longer declared for an app with `forms`.
5. **Two ceilings price the hosted form.** The hosted-form sample (two text questions, no part)
   now guards the BASE form at 512 B slack. A new every-part sample (`EVERY_FORM_PART_SAMPLE_APP`,
   forms drawing each part; a unit test holds it to the runtime's list) is the budget of the parts,
   with an 8,192 B wave allowance, so a slice adding to a part needs no gate edit and a wave's worth
   of growth asks for one. `bun run css:budget` and the gate's scope line print what each part adds
   over the base form. Every ceiling's LOOSE side gains a 256 B dead band, so two branches moving
   the same reading by a few bytes land in either order without a one-byte edit. Who may raise a
   ceiling, and with what evidence, is in `.claude/rules/quality-gates.md`.

### Measured (`compileCSSRaw`, default design)

| App                            | Before    | After     |
| ------------------------------ | --------- | --------- |
| Two-island sample (no form)    | 148,795 B | 148,795 B |
| `hello-world` template         | 145,291 B | 145,291 B |
| Base form (two text questions) | 172,460 B | 164,971 B |
| Every-part sample              | 172,460 B | 169,040 B |
| `tally` template               | 257,391 B | 256,479 B |
| `typeform` template            | 260,745 B | 260,494 B |
| `fillout` template             | 257,391 B | 257,140 B |

Each part's cost over the base form at landing: one-question 2,665 B, rating 1,029 B, scale
935 B, matrix 935 B, signature 124 B, save-for-later 56 B; closed, file, multi-step and ranking
0 B (everything they draw is also drawn by the base form or CORE today; they are the homes those
pieces grow in). CORE is unchanged (1,708 candidates). Proof that no rendered style was lost: the
server markup of every form of every template and sample, as a page, an embed, an embedded body
and every closed notice, draws no class the full built-in set styles that its app is not served
(12,131 class uses checked; a canary rendering the every-part forms against the base form's set
finds 13 missing, so the check sees a gap). What changed for an app with forms: the classes only
the `form` component type draws (the crud-form and auth-form islands) are no longer sent to an app
whose pages draw no `form`, and the `radio-group` and `select` islands' checked and open styles now
are, where they were missing.
