# Design System Schema Options

> **Feature Area**: Native Admin Dashboard — the recursive option tree the per-type Configuration section is drawn from
> **Schema**: `src/domain/models/api/admin/design-system/component-types.ts` (wire contract), `src/domain/models/app/design/schema-option-tree.ts` (the walk)
> **E2E Specs**: `specs/admin/design-system/schema-options.spec.ts`
> **Decision**: ADR-022 A2 (read-only console), standing rule S1 (anti-enumeration), DEC-121 (catalogued, not drawable, decides the 404)

---

## Overview

`GET /api/admin/schema/component-types/:type` answers _"what does one of them accept?"_ — but it answers it **one level deep**. `introspectType` reads a type's field bag and publishes each key with the primitive or closed union it accepts. That is the right answer for a props table, and it is not enough for the console's Configuration section, which has to name `columns[].format` and list its twelve values.

One more read answers every level:

| Surface                                               | Answers                                      |
| ----------------------------------------------------- | -------------------------------------------- |
| `GET /api/admin/schema/component-types/:type/options` | Every option this type accepts, at any depth |

### The console authors the groups; the engine only knows the options

The Configuration section on a type page is a list of GROUPS — a heading, a schema key, a sentence, and one row per value. None of that is derivable: "Row treatment" is a name a person chose for four unrelated booleans, and the sentence explaining that a bound table honours pagination is written, not computed.

What IS derivable is the option set: the key path, what it accepts, the values it accepts, its default, and the schema's own description. So the split is that the engine publishes the flat option list and the console config supplies the grouping and the prose. A group that cites `table.columns[].format` is then checkable against a path the engine actually publishes, which is what keeps an authored heading from outliving the option it describes.

### Own fields only, because the shared modules drown the type

Every component spreads some of the shared modules — `props`, `responsive`, `visibility`, `action`, `i18n` and the rest. `button` accepts a dozen options of its own; a walk through its shared modules would list several hundred, nearly all of them the automation-action union reached through `action`, and arbitrary HTML attributes reached through `props`. That describes the schema's plumbing rather than the component. The shared keys are published by the detail route as `shared`, so nothing is lost by leaving them out of the walk.

This is the own/shared split `type-introspection.ts` computes, by REFERENCE IDENTITY rather than by key name, so a type that re-declares a shared key after its spread keeps its own field. `kpi` and `form` both do exactly that.

### One row per key path, kinds merged

A union of several object branches reaches the same path more than once. `dataSource.filter[].value` is `string | number | boolean`, so a naive walk emits three rows with one path; `columns[]` is a union of a regular column and an actions column, so `columns[].label` and `columns[].width` each arrive twice.

Rows are therefore merged by path, and the kinds unioned. A table whose key column repeats is read as a rendering bug, and the branch a path came from is not a fact the Configuration section uses.

### Depth 4, and the cut is deliberate

The walk stops at four levels. What it cuts is nearly all one thing: on `table`, most truncated nodes are under `bulkActions` — the automation ACTION union, an entire second schema domain whose parameters belong on the automations pages and not in a table's option list. The remaining truncations are the same shape one level down — a nested action, a nested component. So depth 4 is where a component's own configuration ends and another domain's begins.

### A truncated subtree is a ROW, never a silence

The cut above is only defensible if a reader can see it. A walk that dropped the deep nodes would publish an option list that reads as complete and is not, and the console would render it as the whole story.

So a node cut by the depth limit is published as its own row, marked, rather than omitted. `bulkActions[].action` appears — as one row that says its subtree continues — instead of its nodes appearing nowhere. The same holds for the per-type row cap: reaching it is reported in the response, because a list silently truncated at N is worse than an error, and a cap that fires without saying so is indistinguishable from a schema that shrank.

### Defaults are asked of the decoder, never reconstructed

`withDefault` stores its value as an Effect behind the encoding chain rather than as a readable node, so an AST walk either misses it or rebuilds it — and a reconstructed default that drifts from the decoder is worse than none, because the column exists to be trusted. The decoder is asked the question the column asks, exactly as the props table does. Almost every row answers "unset", and that is the honest output rather than a shortfall.

### The 404 is the detail route's, one level down

An uncatalogued name — a typo, or a type in an unpublished category — is answered **404**, the same status and for the same reason as `GET .../component-types/:type`. A distinct status would let a caller enumerate which types exist but are withheld. A type the catalogue LISTS but refuses to draw still serves its options: refusing to render a live submit control is a rendering bound, and it says nothing about whether an author may read what the type accepts.

### Two smaller facts the same console page needs

The listing carries `categories`, one entry per category with its slug, its heading and how many types it holds. The console's kit index draws a category nav, and counting client-side means every consumer re-deriving a number the registry knows.

The coverage ledger carries `state`, a tri-state beside the `declared` boolean. `declared` answers "did the operator author this", and the overview needs a third answer: a layer nobody declared may still publish inherited values, and one may publish nothing at all. Collapsing those two into "not declared" tells a reader to go and add twelve colours that already ship.

---

## US-ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS: The Console Reads Every Option a Type Accepts

**As a** Sovrium operator reading a component type's page in the design-system console,
**I want to** see every option that type accepts — nested ones and array-element ones included, each with its accepted values and its default,
**so that** I can configure the component from the console instead of opening the schema source, and so that the Configuration section's authored headings stay anchored to options the engine really publishes.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                    | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-001 | Serves a type's OWN options (one row per option, each carrying its key path, what it accepts and the schema's own description) and leaves the shared modules to the detail route                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-002 | A nested object and an array element are addressed by the path grammar the config uses: `pagination.pageSize`, `columns[].format` with its twelve named formats                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-003 | A subtree cut by the depth limit is published as a marked row, and a response that reaches the per-type cap says so                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-004 | An uncatalogued type is answered 404, and an unauthenticated caller is answered 404 rather than 401                                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-005 | The catalogue listing publishes its categories with counts, and the coverage ledger publishes a declared/inherited/not-declared state beside its boolean, `inherited` being a property of the LAYER rather than of its count | ✅     |
| ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS-006 | One group is published per top-level key, and `?group=` answers that group's rows with a closed union exploded to one row per member                                                                                         | ✅     |

### Why the Configuration section needs a second read

A row template binds ONE rows source, `rowsKey` is a single flat `body[key]` lookup, and `$record.` walks no path — so an array hanging off the row a template is drawing is unreachable from config. Publishing `groups[].items[]` would ship exactly that unreachable data.

The engine answers a nested list with a **second read per outer row**: `system-rows-template-resolver.ts` expands two levels of `{ system }` template, and each clone carries its own copy of the inner binding with `$record.` already substituted from its own row. `-006` therefore pins a two-shape contract on one endpoint — the outer read for the group headings, `?group=<key>` for the rows under each — and the group carries `total` so a heading prints its own count without waiting for the inner read.

Two consequences are load-bearing. An unknown group answers an **empty** list: a filter falling back to "everything" would draw every option of the type under one heading and look like a working page. And `schemaOptionTree` is **memoised per type**, because a type page issues one read per group and the tree is a pure function of a build constant.

### Implementation References

The walk lives in `src/domain/models/app/design/schema-option-tree.ts` — a pure domain computation beside `type-introspection.ts`, which it deliberately does not replace: the props table wants one level and the type's own vocabulary, and this wants every level flattened to paths.

Effect 4's AST tags are `Objects` (carrying `propertySignatures`), `Arrays` (carrying `elements` and `rest`) and `Union` (carrying `types`) — not the `TypeLiteral` / `TupleType` spelling a reader coming from other schema libraries will reach for first. A walker written against the wrong tags does not throw; it silently descends nowhere and publishes one flat level.

**Some types legitimately publish zero options.** `flex`, `grid`, `separator`, `spacer`, `icon` and the rest declare nothing of their own beyond the shared modules, so an empty answer is the honest one. The census floors are therefore a catalogue total plus per-type floors on the largest types by name, set above what a walker that sees only the top level would publish.

### Implementation Notes

The criteria are pinned by `specs/admin/design-system/schema-options.spec.ts`, whose 404 assertions each carry a positive control: an admin reading 200 on the SAME path, proving the anonymous 404 is a refusal rather than an unmounted route.
