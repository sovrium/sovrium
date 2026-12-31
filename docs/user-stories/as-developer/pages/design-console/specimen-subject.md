# Specimen Subject — Naming a Type Instead of Writing It Out

> **Feature Area**: Pages — the field that turns one kit page into a per-type route
> **Schema**: `src/domain/models/app/pages/components/component-types/specialty/specimen.ts`
> **E2E Specs**: `specs/pages/design-console/specimen-subject.spec.ts`
> **Decision**: ADR-022 amendment A3 (the specimen bound), ADR-024 (the design system this documents)

---

## Overview

`specimen.component` holds a component **literal**. That is what makes the snippet honest — the drawing and the snippet are projections of one declaration, so they cannot drift — and it also means one declaration draws one type.

A per-type kit route (`/ui-kit/:type`) therefore needs one page per catalogued type, and there is no way to write the routed one: `$param` substitution into a component's `type` is impossible, because that `type` is the discriminant the union decodes on. A placeholder there would have nothing to decode.

So a specimen may instead **name** its subject:

```yaml
pages:
  - name: Kit
    path: /ui-kit/:type
    components:
      - type: specimen
        subject:
          type: $param.type
        showSnippet: true
```

The engine draws its **own catalogue specimen** for that type — the row `GET /api/admin/design-system/specimen-rows` serves, with the illustrative props each type needs to be a specimen _of_ something. That knowledge is not re-derivable per page: rendered bare, `field` emits an empty div and `select` emits an empty box, so a kit page that guessed would document markup the app does not emit.

### It satisfies the one-page-per-type route with ONE config page

`ADMIN-DESIGN-SYSTEM-093` asks that every catalogued type answer 200 at its own schema spelling. That criterion is met by **one** page — a single `/ui-kit/:type` route carrying a single `subject: { type: $param.type }` specimen — rather than by ninety near-identical page declarations. The count is a property of the catalogue, not of the config, which is what makes it stay true when the catalogue grows.

### Exactly one of `component` and `subject`

Both answer "what is drawn", so declaring both leaves no defensible precedence: one would be silently discarded, along with the snippet projected from it — which is the reader's copy-paste. Declaring neither leaves a frame with nothing in it.

Neither half is expressible at the field level, and this rule could not even be a per-branch struct check: `component` is **injected** by the component-type barrel while `subject` is declared in the type's own module, so no single schema node has both in view. `component` is therefore optional at the field level and "exactly one" is a rule one level up.

### It is a struct, not a bare string

`subject: 'button'` is indistinguishable from a caption at a glance, and the engine's own catalogue separates a type from its **variants** and its **states**. The struct leaves room to name one of those later without a second field appearing beside an unrelated string.

Its `type` is a refined string rather than a union of the ninety catalogued literals. The union cannot be referenced from the type's own module without closing the cycle documented there — and it would buy nothing where it matters, because the embedded config-type declaration types a page component as `any` (TS7056), so a `.ts` config gets no autocomplete either way. Inlining ninety literals into the published JSON Schema for that is a cost with no return. The membership test happens instead where the catalogue is reachable, and can say _which_ type was meant and why it was refused — a union member mismatch cannot.

### Or from the row, where there is one

`$record.<field>` names a column of the row a specimen is expanded from, which is the other axis: one declaration, one card per row of a read endpoint, rather than one page per URL. It requires a record-binding ancestor and defers its catalogue test to row expansion — see [`record-refs-in-row-templates.md`](record-refs-in-row-templates.md), which owns that rule for every component rather than only for this one.

### A named subject is checked three ways, and each catches a different silence

| Refused                                           | Because                                                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `$param.<name>` the page path never declares      | It resolves to nothing on **every** URL rather than failing on one                                                             |
| An uncatalogued literal (`buton`)                 | A typo the catalogue can see, whose alternative is a kit page with a hole in it                                                |
| A literal a specimen may never draw (`form`)      | The write-path refusal is about the preview **frame** (ADR-022 A3 clause 2), so naming it is the same hazard as writing it out |
| `$record.<field>` with no record-binding ancestor | Nothing ever expands the component, so the reference is never handed a row and the literal text ships                          |

A `$param` subject is deliberately **not** checked against the catalogue: its value is a URL segment rather than a config fact. An unknown or refused segment is a **request-time 404**, on the anti-enumeration grounds every route parser in the codebase gives — a mistyped URL that silently rendered some page makes a broken link look live, and an empty frame would leave a reader believing the type has no specimen rather than no existence.

### And a named subject may be given a VIEWPORT, which is a different axis again

> The criteria are `ADMIN-DESIGN-SYSTEM-240` … `-245` in [`console.md`](../../../as-business-admin/admin/console/design-system/console.md).

`subject` answers _what_ is drawn. `viewport` answers _at what width_ — and it is a separate field rather than a fifth axis beside `variant`/`size`/`state` because it changes the **document**, not the subject.

```yaml
pages:
  - name: Component
    path: /design-system/components/:name
    components:
      - type: specimen
        subject:
          component: site-header
        viewport:
          width: 375
```

A specimen drawn inline sits in the host page's document, so every `@media` rule in it answers the **browser** viewport. Constraining the box it sits in narrows the markup and changes nothing else: the subject squeezes sideways and overflows instead of collapsing to the layout it actually has at that width.

A `@media` query has exactly one input and nothing inside a document can change it, so the only way to render a component _at_ a width is to give it a document whose viewport **is** that width.

Two consequences worth stating, because neither is obvious from the field:

- **It requires `subject.component`.** A framed re-render only earns its document where the subject has a layout that changes with width, and that is the operator's own composed template. An engine catalogue specimen is one control drawn from illustrative props; framing a `button` at 375 costs a document and shows the same button.
- **It is a frame, not a second host.** A framed document is linked from nothing, carries no rail and no chrome, and is embeddable only by its own origin. The one axis that crosses the boundary is the scheme, and it resolves from the same two inputs in the same precedence the hosting document uses.

---

## US-PAGES-DESIGN-CONSOLE-SPECIMEN-SUBJECT: One Kit Page Serving Every Component Type

**As a** developer or operator documenting a Sovrium app's component kit,
**I want to** declare one page whose specimen takes its subject from the route,
**so that** every catalogued type has a page without ninety near-identical declarations — and so a type added to the catalogue gains its page without anyone editing config.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                      | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DESIGN-PRIMITIVES-013 | A routed subject should draw the type the ROUTE names, so one page serves two different types  | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-014 | A segment naming no drawable type should 404, rather than drawing an empty frame               | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-015 | A subject named by literal should draw exactly as one named by route                           | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-016 | A specimen drawing two things, nothing, or an unresolvable subject should be refused at BOOT   | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-023 | A refused type should be reported in place, not 404, once the PAGE has vouched for the segment | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-032 | A named `components[]` template should be drawn on its own, with the config that declared it   | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-033 | The drawn template's own `$t:` keys should resolve, leaving the page around it alone           | ✅     |

### Implementation References

- **The field**: `subject` in `specimen.ts`, beside the barrel-injected `component` (optional), with its `SpecimenSubject` struct.
- **The rules**: `src/domain/models/app/design/design-console-component-validation.ts`, bundled into `AppSchema`'s existing final `Schema.filter` for the deep-instantiation reason recorded at that call site. Per-page rather than over the whole tree, because a `$param` subject is only meaningful against the path of the page that hosts it.
- **The refused set is read, not restated**: `SPECIMEN_REFUSED_TYPES` from the leaf `specimen-refusal.ts`, a superset of the catalogue's `EXCLUDED_TYPES`.
- **Renderer**: a named subject resolves to the engine's catalogue specimen, and an unknown or refused routed segment answers 404.
- **A specimen is addressable TWO ways, and the renderer decides which.** `nameSpecimen` stamps `data-component: <the subject>` on the drawn root, but returns early when that root already publishes one, so as not to mint a second element claiming a name the renderer owns. `badge` is drawn as a `container` that publishes nothing, so the stamp lands; the `table` island mount host publishes `data-component="data-table"` itself, so the drawing is reachable through `data-island`.
- **`-014` and `-023` are the two polarities of ONE rule, not a contradiction.** With no `page.params` declaration a page has said nothing about which segments it serves, so the specimen is the only authority on whether a URL is real — and one that cannot draw the named type has no page to show (`-014`). A page that DOES declare `params` has stated its route's domain, and that statement outranks any single component: a permitted segment answers 200 and an undrawable specimen reports its refusal in place, as it does for one row of an index (`-023`). Without that rule, adding a specimen to a page would silently narrow which URLs the page serves, and `ADMIN-DESIGN-SYSTEM-093` — a documentation page for every catalogued type, including the two the catalogue refuses to draw — could not be satisfied by a config page at all. See DEC-120.
