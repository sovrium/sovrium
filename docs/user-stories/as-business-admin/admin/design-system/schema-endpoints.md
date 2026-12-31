# Design System Schema Endpoints

> **Feature Area**: Native Admin Dashboard — the schema reads the design-system console is built on
> **Schema**: `src/domain/models/api/admin/design-system/component-types.ts` (wire contracts), `src/domain/models/app/pages/components/component-types/catalog.ts` (the catalogue facts)
> **E2E Specs**: `specs/admin/design-system/schema-endpoints.spec.ts`
> **Decision**: ADR-022 A2, standing rule S1 (anti-enumeration)

---

## Overview

The design-system console is declarative config. A config page cannot call `introspectType('button')` in-process: it binds rows through a `dataSource.system` — an endpoint, a `rowsKey`, a `totalKey` — so every fact the console draws has to be reachable over the wire.

Three reads, two routes plus one flag:

| Surface                                       | Answers                                          |
| --------------------------------------------- | ------------------------------------------------ |
| `GET /api/admin/schema/component-types`       | Which components does this engine draw?          |
| `GET /api/admin/schema/component-types/:type` | What does one of them accept?                    |
| `GET /api/admin/design-system.json?flat=1`    | The token document, as a table instead of a tree |

### One envelope, because the consumer is a component and not a person

Every response is `{ items, total }` — the same rows envelope `SystemSourceSchema` defines, whose `rowsKey` defaults to `items`. That is not a stylistic choice: a bespoke key would make every console page carry a `rowsKey:` line whose only job is to say what the default says. The catalogue is not paginated either, because it is bounded by the schema rather than by data, and a console that hid part of it would be lying about what the engine draws.

### A refused type is LISTED, with its own sentence — and its detail is a 404

One type is catalogued but never drawn: `form` emits a live submit control unconditionally — in its static mode over the fields declared on it, and in its table-bound mode writing a record back — and ADR-022 A3 clause 2 says a preview frame may carry no write path.

Hiding it from the listing would read as _"this type does not exist"_, which is false and leaves the author nothing to act on. Listing it with the reason attached says both that the type is real and why the console will not draw it. Each refused type carries **its own** sentence rather than one shared across several: a sentence written once and pasted across N types goes false on all N together, and no reader can tell which one it stopped describing.

The detail route answers **404** for that same type. Listing a refusal is observability; opening its page would be the preview frame the refusal exists to prevent. And it is the same 404 an unknown type gets — a distinct status would let a caller enumerate which types exist but are withheld.

### `title` is the CATEGORY's heading, and there is a reason it is not the type's

Nothing in the product owns a human-readable name for an individual component type. The registry's only display strings are its per-category headings (`interactive` → `Interactive`), and the type literal (`table`) is what an author actually writes in config. Title-casing the literal here would invent a second name for the same thing and then put the invented one on the card, which is how a vocabulary splits. So a row carries the type verbatim plus the heading of the group it belongs to — exactly what a card index grouped by category needs.

### There is no class-provenance read (`-005`, `-006`)

shadcn/ui is Sovrium's design system (ADR-045), and an app's own customisation is readable in its `design.components` block, so the console publishes no per-class provenance. `-005` asserts an admin, the most privileged caller, gets the same 404 on that path as on one that never existed, beside a catalogue read that answers 200 so the 404 cannot be a server that mounted nothing — and `-006` that the published API description does not advertise it.

### `?flat=1` is a projection and never a replacement

`GET /api/admin/design-system.json` serves a **DTCG document**, whose shape is a nested tree of typed groups because that is what the standard specifies. Without the flag it must stay byte-identical — a console convenience must never reshape a published standard format, and an unrelated query param must not reshape it either.

A table cannot render a tree, and the console's page of the operator's own tokens IS a table: N inherited, M overridden, the locked ones marked. So the flag emits the same tokens as rows addressed by dotted path. `inherited` and `overridden` are two fields rather than one tri-state because the page's counters filter on one axis at a time.

### The confidentiality bound

These projections read the SCHEMA and the `design` key. They carry no table data, no `app.env[]` value, and no operator content — a component catalogue describes what the engine can draw, not what this instance holds. Every response object is closed, so an implementer cannot smuggle an extra field into a payload without the contract rejecting it first.

---

## US-ADMIN-DESIGN-SYSTEM-SCHEMA-ENDPOINTS: The Console Reads the Schema Over the Wire

**As a** Sovrium operator looking at the design-system console,
**I want to** read the component catalogue and one type's fields as data,
**so that** the console can be config rather than code.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                  | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DESIGN-SYSTEM-SCHEMA-001          | The catalogue lists every catalogued type across every published category, in the `{items,total}` envelope                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-002          | A refused type is listed with ITS OWN reason; a drawn type carries none; no row links into the retired UI kit                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-003          | One type's detail reports its own fields, its shared module names, and its variant axis with members                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-004          | Detail answers 404 for a REFUSED type and the same 404 for an unknown one                                                                                                                  | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-005          | The class-provenance read is retired: an admin gets the same 404 on it as on a path that never existed                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-006          | The published API description carries no class-provenance operation, while the catalogue operations stay                                                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-007          | The token document should flatten to rows ONLY when asked; any other query leaves it unchanged                                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-008          | An admin gets 200 on every schema read; anonymous and member callers get 404, never 403                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-009          | No mutating verb is answered on any schema read path                                                                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-010          | A `dataSource.system` binding feeds a page from the catalogue with no `rowsKey` declaration                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-011          | A type's detail publishes its category's STATE vocabulary, each state naming `rendered` or `depicted`                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-012          | The variant and size axes are published FLAT on the detail, and their widths on each list row                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-013          | Each list row says whether a card carries a canvas, and what to stamp in its place                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-014          | Each list row carries a props count for every type and this app's own usage count                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-015          | The detail carries the section gates, this app's usage as rows, the category siblings and the snippet                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-016          | Each listed type that is refused carries the refusal reason as a machine value beside its sentence                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-017          | Every FIELD type is listed in the rows envelope, each row carrying its category, that category's heading and the group boundary a composed form heads on                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-018          | The variants × states matrix is published as FLAT cells, each naming both axes and the state's source, with the first variant's run marked as the state exhibit, empty when either axis is | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-019          | Every list row carries the one line that says what its type is FOR: never empty, never the type name again, and never one sentence repeated across the catalogue                           | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-020          | The per-category counts are published keyed by slug, so a sidebar badge's dot path can address one category                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-021          | The detail record carries the same purpose line the summary does, from the same source                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-022          | A caller can cap the route list and is told how many rows were left behind; the app-wide count does not move                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-023          | Every field-type row carries a deterministic sample value and a read-only flag, both derived from the registry                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-024          | States resolve per TYPE first and fall back to the category, so two types in one category can publish different strips                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-025          | A state reached by a zero-row data binding publishes `rendered`, not `depicted`                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-026          | A row-scoped state names its scope, so "a row is selected" is not published as "the component is selected"                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-027          | Every catalogued type publishes exactly the strip the console draws on it, and a type it draws none on publishes none                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-028          | Every cell names its reach truthfully across the whole catalogue: a pointer state is never published as rendered                                                                           | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-REGRESSION-2 | An admin reads two types of one category and gets two different, honestly-sourced strips                                                                                                   | ⏳     |

### The state vocabulary is keyed by TYPE

Two types of one category can draw different strips: a `table` has `Default, Row hover, Row selected, Loading, Empty`, a `filter-bar` has `Default, Hover, Focus, Active, Empty`, a `chart` has `Default, Loading`. So states resolve per type first and fall back to the category (`-024`), and every catalogued type publishes exactly the strip the console draws on it, or none (`-027`).

- **The data reach (`-025`).** `empty` is reached by the data source returning no rows. The console reaches a genuinely empty component for real — `query: { rows: '0' }` on the specimen endpoint — so the state publishes `rendered`.
- **The row scope (`-026`).** `Row hover` and `Row selected` are states of a row INSIDE the component. A published state therefore says which scope it applies to, or a consumer reads "a row is selected" as "the component is selected".
- **The reach is a property of the STATE, not of the type it hangs on (`-028`).** A pointer or transient cell publishes `depicted`; every other cell is reached by a binding the renderer reads and publishes `rendered`. `input` is the pair that makes it discriminating: `hover` and `invalid` sit side by side in one strip. `loading` is `depicted`, because a fetch in flight is a transient the console cannot hold still.
- **`open` is `depicted`** on the three types that surface a popup — `date-picker`, `date-range-picker` and `dropdown-menu` (DEC-146). The specimen draws the popup's OWN markup, so its appearance is real, but its POSITION is the console's arrangement and its MODALITY is dropped. The cell sits SECOND in each strip, beside `default`. No fourth type carries it, and `ADMIN-DESIGN-SYSTEM-132` holds that line from the rendered side: DEC-146 refuses `dialog`, `alert-dialog` and `drawer` outright, because modality is what they are.

### `categoryCounts`: the shape a badge can address

The list read publishes `categories: [{ slug, title, count }]`, counted from `items` so the nav and the grid beneath it cannot disagree. A sidebar badge is `{ endpoint, valuePath }`, and `valuePath` is a **dot path** into the response envelope (`SidebarBadgeSourceSchema` in `src/domain/models/app/pages/components/component-types/layout/sidebar.ts`, default `total`), which cannot index an array by a member's field. So the response also publishes `categoryCounts`, the same per-category figures keyed by slug (`{ interactive: 6, 'form-controls': 15 }`), derived from the same `componentTypeCategories(items)` call in `handleListComponentTypes`: one derivation and two projections.

A `?category=` filter narrowing `total` is not used: one badge per category would make one full catalogue read each, and every such read writes a design read audit event.

**One invariant the mechanism depends on**: no category slug may contain a `.`, or a dot path would split it into two hops and resolve nothing. `-020` asserts it.

### Implementation References

- **Contract**: `src/domain/models/api/admin/design-system/component-types.ts`, barrel-exported from `src/domain/models/api/admin/design-system/index.ts` beside the DTCG export contract.
- **Catalogue facts**: `src/domain/models/app/pages/components/component-types/catalog.ts` — `CATALOG_COMPONENT_CATEGORIES`, `catalogedTypesOf`, `EXCLUDED_TYPES`, `CATALOG_CATEGORY_TITLES`.
- **Introspection**: `introspectType` / `TypeIntrospection` in `src/domain/models/app/design/type-introspection.ts` — schema-AST only, which is why `defaultValue` is asked of the DECODER rather than reconstructed from the AST.
- **Routes**: `src/application/use-cases/admin/schema-read-operations.ts`, mounted by `src/presentation/api/admin/read-operation-routes.ts` behind the admin tier beside `/api/admin/design-system.json`.
- **The counts in the specs are DERIVED, never copied.** `EXPECTED_TYPES` reads the catalogue.
- **Every 404 assertion carries its positive control.** A 404 for "no such route" is byte-identical to a 404 for "you may not have this" — the indistinguishability is the point of S1, and it means an unauthorised-caller assertion passes trivially against a server that never mounted the route. Each such test proves an admin gets 200 on the same path first.

---

## The matrix is ONE rows binding

`cells` exists because the matrix is the one exhibit on the type page that a nested binding cannot draw. Every cell must be addressable as `design-system-specimen-<type>-<variant>-<state>` — an identifier composed from BOTH axes — and inside an inner template the inner record **replaces** the outer rather than merging with it (`APP-PAGES-SYSTEM-ROWS-TEMPLATE-007`). So a per-row cell beneath a nested binding names one axis or the other and never both. Stamping the state markers on every cell is not an answer either: `ADMIN-DESIGN-SYSTEM-098` pins each state at `toHaveCount(1)`.

### `exhibit` — because a row cannot know it is the first row

The cell carries `exhibit: boolean`, true exactly where the cell's variant is `variants[0]`. `data-design-state` answers _which states does this type have_, so it belongs to ONE run. A config page has nothing positional to say that with: `visibility.record` compares one named field against a literal, and the row expansion injects no implicit index. The producer therefore says it, on the row, for the same reason `source` is said on the row.

**And not `variant eq 'default'` at the reading end**: that gate marks nothing at all the first time a type spells its first variant otherwise — silently, because a page marking zero cells still renders.

Flat, the matrix is one rows binding with no nesting at all. The row template that draws it:

```ts
{
  type: 'specimen',
  subject: { type: '$param.type', variant: '$record.variant', state: '$record.state' },
  props: { 'data-testid': 'design-system-specimen-$param.type-$record.variant-$record.state' },
}
```

Five facts make that shape legal:

- **A `$param.` beside a `$record.` in one row template is legal, because they resolve at different stages.** `resolveRouteParamProps` runs page-wide in `prepareRequestPage`, BEFORE any data-source resolution; `expandSystemRowTemplates` runs after. By the time the row pass sees the node, `subject.type` is already the literal segment value. The route-mode specimen pass in between does not consume the node either — `subjectAwaitsARow` returns true when any of `type`/`component`/`variant`/`size`/`state` holds a `$record.`, and returns the node untouched.
- **`$record.` substitution reaches into `subject`.** `subject` is not one of `RECORD_SUBSTITUTION_OWN_KEYS` (`props`, `content`, `dataSource`, `children`), so it goes through `mapStringsDeep` — genuinely recursive over nested bags. `props` is deep as well, not top-level only.
- **Both tokens survive in one string.** `$param`'s grammar is `[A-Za-z_][A-Za-z0-9_]*` and `$record`'s is `[a-zA-Z0-9_]+`; neither admits `-`, so each token ends at the literal separator and `…-$param.type-$record.variant-$record.state` tokenizes cleanly.
- **`subject` is an open `Schema.String` bag, so a closed union cannot reject `$param.type`** — the schema says so deliberately, and defers the catalogue membership test to where the catalogue is reachable. Two decode preconditions still apply: the page path must declare the `:type` segment, and every `$record.` leaf needs a record-binding ancestor (which the rows node supplies). And `subject.type`/`variant`/`state` must each be a **whole-value** reference — `'btn-$param.type'` fails both the reference parse and then catalogue membership. Mixed literal-plus-token strings are free-form only in `props`.
- **The identifier goes in `props['data-testid']`, NOT in `props.id`.** `id` is a reserved pass-through and is emitted as the HTML `id` attribute; `getByTestId` resolves `data-testid`, since no `testIdAttribute` is configured and Playwright's default stands. Worse than merely not matching: with no `data-testid`, `buildDefaultTestId` assigns a generic one by component type, so a row of containers would emit N elements all carrying `data-testid="container"`.

## Two authoring facts for the pages that bind these reads

- **An endpoint-form `label` is NOT `$t:`-resolved; an `aria-label` IS.** So a control whose visible text must be translatable cannot carry it in `label` — the page either ships the literal, or puts the translatable text where resolution reaches.
- **`description` is deliberately NOT an endpoint field** (DEC-125). A per-type deck sentence is a sentence, which DEC-117 refuses: it freezes authored English into a published OpenAPI contract, and `$t:` runs over `props`, so a sentence crossing the wire can never be translated. The descriptions live in the page as blocks each gated on `visibility: { record: { field: type, eq: … } }` (DEC-123).
