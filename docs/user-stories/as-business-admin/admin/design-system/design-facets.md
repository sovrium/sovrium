# Design System Facet Endpoints

> **Feature Area**: Native Admin Dashboard — the operator-document reads the design-system console is built on
> **Schema**: `src/domain/models/api/admin/design-system/facets.ts`
> **E2E Specs**: `specs/admin/design-system/design-facets.spec.ts`
> **Decision**: ADR-022 A2, standing rule S1 (anti-enumeration)

---

## Overview

The design-system console is declarative config. The sibling document ([`schema-endpoints.md`](./schema-endpoints.md)) covers the reads describing what the ENGINE can draw; this one covers the reads describing the operator's own system.

**The design-system console is a FUNCTION of the operator's app; a preset page is a CONSTANT.**

The component catalogue is the same rows on every instance of a given build. Everything here changes when the operator edits their config: their tokens, their sentences, the bytes their design system weighs, the routes their pages write. A config page cannot read any of it in-process, because a config page is a constant — so each fact needs an endpoint.

Five reads:

| Surface                                       | Answers                                                       |
| --------------------------------------------- | ------------------------------------------------------------- |
| `GET /api/admin/design-system/tokens?group=`  | What is this system made of, and how much of it did I choose? |
| `GET /api/admin/design-system/guidance?kind=` | What did I write down, and what was the reason I gave?        |
| `GET /api/admin/design-system/coverage?key=`  | Which layers are mine and which are the platform's showing?   |
| `GET /api/admin/design-system/exports`        | What am I about to hand an agent, and how big is it?          |
| `GET /api/admin/design-system/usage?subject=` | Where is this already written in my own pages?                |

### One envelope, plus the scalars a headline binds

Every response is `{ items, total }` — the rows envelope `SystemSourceSchema` defines, whose `rowsKey` defaults to `items`, so a page binds one with no extra declaration.

Two responses carry a scalar beside the rows, and both for the same mechanical reason: a `kpi` reads one value through `dataSource.system.valuePath`, which is a DOTTED path. It _can_ reach into an array — `readDottedPath` (`use-kpi-system-value.ts`) reduces over `path.split('.')` and indexes each segment as a plain object key, and an array answers a numeric-string key — so `items.0.bytes` resolves. What it cannot do is name a row by anything but its POSITION, and the position of a row in a read the operator can filter, sort or extend is not a fact worth building a headline on. The token read carries `summary`, so `summary.overridden` is the counter of what the operator chose; the coverage read carries `declared`. Counting the rows in the page instead would mean shipping the whole token table to a headline that wanted three integers.

`summary` describes the rows THIS response carries, filter included. A summary that silently counted the unfiltered document would make `?group=color` print the whole system's totals beside six colour rows, and no reader could tell which number they were looking at. The page that wants the system-wide counters binds the read without a filter, which is what "system-wide" means.

### The guidance split runs on the server, and it has to

`design.voice.prefer` is an array of bare strings. Such an entry is usually written as an instruction followed by the reason for it, because that is how a writing rule is usefully stated — and a reader obeying the rule needs the sentence they must obey, not the opening clause of a paragraph about why.

There is no `rationale` field to bind, so the two registers can only come from SPLITTING the declared line, and the split can go wrong in exactly two silent ways: it can drop words, and it can cut inside a quotation. A rule whose first sentence-ending period sits inside a quoted phrase is cut straight through by a naive split on the first period.

A config page has no string operations at all, so the split cannot move to the page. Publishing the raw line and splitting it in a renderer would put a second quote-parser in the presentation layer, where it would drift from the first. So the endpoint runs `splitGuidanceLine` and publishes both halves — and `reason` is ABSENT, never empty, for a one-sentence rule, because a blank second register would draw an empty paragraph under every one of them and inventing a rationale would be the worse lie.

### Every sentence is addressed by its config position

A guidance row's `path` is `design.voice.prefer[2]`, `design.colorRoles.primary`, `components[section-header].guidance.usage` — the same vocabulary the export uses to report an unmappable token. It is unique across the response, and it is the line a reader would open to change the sentence. The alternative, an ordinal within a kind, is unique too and tells nobody anything.

`kind` spells the whole declaration rather than splitting into a subject plus a register, so `?kind=voice.avoid` means exactly one thing. A component's three registers (`usage`, `when`, `dont`) are three kinds rather than three fields on one row, because the Components page draws them under three headings and a row carrying two empty sentences would need a filter in the page to avoid drawing blanks.

### `dark` rides on the token's own row

`design.darkColors` has no home in the DTCG tree — the document publishes one value per token. So a swatch that prints the value it PAINTS has no way to know what it paints under `?scheme=dark`, and would print one colour while painting another.

Carrying the counterpart on the same row keeps the two halves of one token together. A parallel dark listing would have to be joined back by path, and a join a page cannot perform is a join that gets performed wrong.

It is ABSENT, never a copy of `value`, when nothing was declared. "The same colour in both schemes" and "no dark scheme was ever chosen" are different facts, and the console's dark-contrast disclosure turns on exactly that difference.

### `?group=shadow` is the one place this read and `?flat=1` differ, deliberately

`GET /api/admin/design-system.json?flat=1` projects the DOCUMENT, and skips every `$`-prefixed member so that `$description` does not land in the palette table. The elevation ramp is published under `$extensions.shadows`, so the document projection cannot carry it.

Foundations draws elevation as a family beside spacing and radius, and a token table that omitted it would under-report the system the page is documenting. So `?flat=1` mirrors the document's tree and this read mirrors the console's families. The rows have one shape; the difference is one group, stated here rather than discovered. The ramp carries per-step `provenance` (`declared` / `inherited`) — the only group whose provenance the document itself publishes — so no second derivation fills the row.

### `count` is not `declared`

The coverage ledger's two numeric-looking answers separate on the layers that have an inherited half. `count` is how many entries a layer publishes, defaults included; `declared` is whether the operator wrote any. Twelve colours ship whether or not anyone chose them, and a single number would make an untouched palette read as a decision.

This is answerable only against the `App`. The exported document merges inherited and authored values, which is the point of it, and only the shadow ramp carries a per-value provenance — so a reader of the export genuinely cannot tell the two apart for any other group.

### Usage recurses, and skips `props` whole

Both properties are load-bearing. A top-level-only walk of `pages[].components[]` misses every nested type, `button` among them, so a flat counter would print "0 routes" for a type in use, indistinguishably from a type that genuinely has no usage anywhere.

And `props` carries native HTML attributes whose values collide with type names (`props.type: 'button'`, `props.type: 'checkbox'`), so a walk that descends into `props` over-counts them.

`subject` discriminates the two questions that look like one: a component TYPE for the per-type page's "Used on" section and the kit card's page count, a named TEMPLATE from `components[]` for the Components card. Same walk, same exclusion, different key — so one contract rather than two endpoints entitled to disagree about the collision.

### Routes rather than a bare count

"Used on 38 pages" tells an author that changing this is expensive; it does not tell them what it reaches. The count is derivable from the list and the list is not derivable from the count, so the list is published and `count` rides along because a card index prints it once per catalogued type and `items.length` is not something a bound column can render.

A subject nobody writes is a row with `count: 0` and empty `routes`, never an absent row: the card index draws a card per catalogued type either way, and an absence would make "unused" indistinguishable from "not a type".

### The export ledger measures, it does not restate

The "For agents" page prints a size, a line count and a section count beside each download. Every figure here is taken from the same builder the download serves, in the same request.

`bytes` is an integer and not a `"11.2 KB"` string, even though the page prints the string and config has no arithmetic. A rendered label in a wire contract makes the API own a unit convention and a rounding rule, and the next consumer that wants MB gets neither; the unit belongs to the renderer. `sections` is markdown-only — a JSON document has groups, not sections, and inventing a count for it would put a false parallel on the page.

`excerpt` is a prefix of the served bytes, never a summary of them. A link says a file exists; an operator about to paste their whole design system into someone else's context window should be able to see what they are handing over without leaving the page.

### The confidentiality bound

These projections read `design.*`, `components[].guidance` and the PATHS of `pages[]`. They carry no table data and no `app.env[]` value. The usage read is the only one that touches `pages[]` at all, and it publishes a route path and a count — never a page's content. Every response object is closed, so an implementer cannot smuggle an extra field into a payload without the contract rejecting it first.

Reads only, behind the admin tier, answering **404** — never 403 — to an anonymous or non-admin caller. There is no request-body schema in this family because there is nothing to write to.

---

## US-ADMIN-DESIGN-SYSTEM-DESIGN-FACETS: The Console Reads the Operator's Own System Over the Wire

**As a** Sovrium operator looking at the design-system console,
**I want to** read my own tokens, my own writing rules, what I actually declared, what my exports weigh and where each component is already used — as data,
**so that** the console can be config rather than code, and so that every figure it prints beside a link is one it measured rather than one somebody typed.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DESIGN-SYSTEM-FACETS-001 | The counts describe the rows returned, and the colours the operator declared are the ones reported overridden                                                                                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-002 | `?group=` narrows rows and counts together; an unknown group answers empty rather than 404                                                                                                                                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-003 | A token's dark counterpart rides on its own row, and is absent rather than echoing the light value                                                                                                                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-004 | `?group=shadow` serves the elevation ramp the document projection cannot carry                                                                                                                                                                                                           | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-005 | A declared rule splits so that rejoining reproduces it exactly and neither half breaks a quotation                                                                                                                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-006 | Every sentence is addressed by its config position, uniquely; a zone's rules stay out of the house rules                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-007 | Each export is measured against the bytes that endpoint actually serves, excerpt included                                                                                                                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-008 | A layer with entries nobody declared reports `declared: false` with a non-zero `count`                                                                                                                                                                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-009 | Usage recurses into nested components and never counts a native `props` attribute that collides with a type name                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-010 | `?subject=component` answers for a named template; an unused subject is a row with no routes, not an absence                                                                                                                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-011 | An admin gets 200 on all five reads; anonymous and member callers get 404, never 403                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-012 | Each guidance sentence carries an ORDINAL within its own kind, so a row template can print a position                                                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-013 | The mark is published as ROWS with its geometry beside them; an undeclared mark answers rather than 404s                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-014 | The imagery rules and the mark's misuse rules are published as guidance sentences, each family its own kind                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-015 | Every row carries the EXACT literal a page prints: a padded ordinal, a token leaf, an imagery verdict                                                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-016 | Each zone is published as its pattern, its name and a voice-override flag, with no accent budget                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-017 | The mark's accessible name rides on every rendering row, not only on its own fact row                                                                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-018 | Each colour row carries the conversions and measurements a config page has no arithmetic for: its hex, its gamut, and its contrast against the ground                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-019 | The read says whether a dark palette was declared at all, and lists what became no token                                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-020 | A declared type-scale step's size and leading are lifted out of the typography composite a page cannot cut                                                                                                                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-021 | The declared sentences narrow to one subject, so a per-component card can fetch its own guidance                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-022 | EVERY declared layer publishes a human value saying what is there, computed from the config and not reproducible from its count and label                                                                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-023 | Restyled component types are reported against a denominator read from the live catalogue, never a literal                                                                                                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-024 | The code group answers one row per syntax role `design.code.tokens` colours, in role order, each naming the colour token that paints it by its path and carrying that token’s colour and grade on the code block in both schemes; an app colouring no role answers the group with no row | ✅     |
| ADMIN-DESIGN-SYSTEM-FACETS-025 | A query parameter a read does not declare is ignored and the unfiltered answer is served; a declared one holding an unknown value is refused with a 400                                                                                                                                  | ✅     |

### A count is not an answer — the human value per layer

A coverage row carries a `count` and a `label`, and neither says what the layer holds: that the ramp is neutral, that a spacing scale is compact everywhere, that no zone has an accent budget. So the row publishes one more string, `summary`, computed in `coverageFacet` (`src/domain/models/app/design/design-system-coverage-service.ts`) beside the count it sits next to: `21 roles, neutral ramp`, `9 steps · 2 families`, `15 writing rules · tu`. It is the EMPTY string for a layer with nothing to characterise beyond its count. `designCoverageRowSchema` is closed (`strictKeys: true`), so a config page cannot smuggle a field of its own.

**Who owns the strings.** They are owned by `COVERAGE_LAYERS` in the same file — the table that owns `label` and `configPath` — as a per-layer `summarise: (app) => string` beside `platformSupplied`. The rule that keeps it closed: **the summary is computed, never authored, and a config page may only bind it — never compose it.**

**A whole string rather than a `detail` suffix.** A suffix appended to `{count} {label}` cannot express `0 of 89 types restyled`, which does not lead with the layer's count, nor `9 steps · 2 families`, which spans two layers.

**`-022` does not merely assert the field exists.** The oracle is that the summary carries information the two fields beside it cannot: at least one row must not be reproducible from `count` and `label`, and the writing-rules layer must name its registers (the spec's app declares two `prefer` rules and one `avoid`; the count is three, and three is the one thing that cannot tell an operator their charter is lopsided).

### One row, one layer

**A row never spans two layers.** Merging `radius`, `elevation` and `motion` would give a reader ONE status badge for three independently declarable layers. `configPath` is the address an operator acts on, and three addresses under one badge is one address lost.

**`types-restyled` is the one layer whose figure is a RATIO.** It is keyed over `design.components` (_"Classes on the components the ENGINE draws, keyed by component type"_), and a bare count of 3 is unreadable without the catalogue it is 3 of. The denominator is read from the live catalogue on every call, never a literal, and `-023` reads the catalogue total in the same run rather than comparing against any number written down.

`state` is a three-value union and the envelope publishes `declared`, `inherited` and `notDeclared` scalars, which is what a page's counters and its Status column bind.

### The typography composite, and the two members lifted out of it

A `typography.*` token's value is a bundle — family, size, weight, tracking, leading — and it is the one group with no single CSS spelling, so the row renders it as `fontFamily: Inter; fontSize: 2.75rem; fontWeight: 700; lineHeight: 1.1`. A page binding those rows can reach neither member: it has no string operations to cut the composite, and a record reference names a field rather than a path, so `$record.value.fontSize` resolves `$record.value` and ships `.fontSize` as literal text.

`-020` publishes `fontSize` and `lineHeight` beside the composite that carries them. The size is a STRING because the unit is half the fact — `2.75rem` and `44px` are different declarations. The leading is a NUMBER, which is the shape both the config and the token format give it; a string would freeze a formatting choice into the contract, which is DEC-117's objection to a pre-rendered `17.40:1`.

Both are read from the token document and spelled by the serialiser that spells the composite, so the lifted halves and the value they came out of cannot come to disagree. Both are absent on a non-typography row, and `lineHeight` is absent for a step that declared a size and no leading — a real state, since such a step takes its leading from the cascade.

**This is the DECLARED half of `ADMIN-DESIGN-SYSTEM-052` only.** The platform ladder stays on `GET /api/admin/design-system/type-ladder`, and keeping the two apart is what stops an engine default being shown as an operator's declaration.

### `-021` is a filter, not three more fields on the usage row

`ADMIN-DESIGN-SYSTEM-050` draws one card per declared reusable component, each carrying its own `components[].guidance` beside its specimen. A card is a row of the usage read, and a row template binds one source — so the guidance arrives either as more fields on a usage row or as a second read the card makes for itself.

It is the second, and the reason is drift rather than taste. Those sentences are **already published here**: each is a row of this facet, cut into the `instruction` a reader obeys and the `reason` the same line gave for it, with its `path`, its `ordinal` and its `index`. Copying the raw `usage` / `when` / `dont` onto a usage row would publish one operator sentence in a second, unsplit shape from a second endpoint — a card printing the whole line where every other guidance surface prints the two registers, and a second unchecked path around the rejoin invariant `ADMIN-DESIGN-SYSTEM-089` asserts. One fact, one shape.

`label` is every row's own subject already, so the filter reaches a component, a colour role and a zone on the same terms, and it composes with `kind`. It stays an OPEN string — a label is the operator's own word, with no closed set to check against — and an unknown subject answers zero rows rather than 404, matching `usageQuery.name`: whether a subject exists is the configuration's question, and answering it twice would give two reads an opportunity to disagree.

A card reaches it through a nested `{ system }` binding whose `query` carries `$record.name` — the bounded depth-2 expansion of `APP-PAGES-SYSTEM-ROWS-TEMPLATE-007`, and the one reference position it permits. The cost, stated plainly: one request per card rather than one per page, bounded by the number of templates an operator hand-writes in `components[]`.

### Implementation References

- **Contract**: `src/domain/models/api/admin/design-system/facets.ts`, barrel-exported beside `component-types.ts` and the DTCG export contract.
- **The token rows are `flatTokenRowSchema`, reused verbatim** from `component-types.ts` rather than restated, so `?flat=1` and this read cannot describe different systems.
- **The split**: `splitGuidanceLine` in `src/domain/models/app/design/guidance-line.ts` — quote-aware, and the thing `ADMIN-DESIGN-SYSTEM-089` asserts against on the page.
- **Declaredness**: `declaredNamesOf` in `src/domain/models/app/design/design-system-token-rows-service.ts` computes, per token group, which names the operator wrote. The coverage ledger generalises it to the layers that are not token groups.
- **The usage walk**: `usageFacet` in `src/domain/models/app/design/design-system-usage-facet-service.ts`, which carries the `props` exclusion and the recursion.
- **Routes**: `src/application/use-cases/design/read-operations.ts`, mounted by `src/presentation/api/admin/read-operation-routes.ts` behind the admin tier beside the schema reads.
- **No separately named `motion` endpoint.** A duration is a row like any other (`?group=duration`); an easing CURVE is a drawing, and a drawing is a renderer's job rather than a payload's. See below.

### Plotting an easing curve

`ADMIN-DESIGN-SYSTEM-068` recovers the four control points from an SVG path's own endpoints and compares them to the token's `$value`, so the drawing is DERIVED from the resolved curve — four hand-drawn paths would satisfy every other assertion and rot the first time an app declared its own easing.

An SVG path is drawn, not printed, so no row can carry it. The drawing is `swatch` with `variant: curve` — see `docs/user-stories/as-developer/pages/design-console/easing-curve.md` (`US-PAGES-DESIGN-CONSOLE-EASING-CURVE`). Naming the variant keeps the colour flags and the curve flags inert under each other's mode. `APP-PAGES-DESIGN-PRIMITIVES-010` recovers the four ratios from the path's own endpoints exactly as `-068` does, so whichever renderer satisfies one satisfies the other.
