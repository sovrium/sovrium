# `$record` in a Component's Typed Fields — One Declaration, One Row Each

> **Feature Area**: Pages — the substitution that turns a row template into a card index
> **Schema**: `src/domain/models/app/pages/record-reference-validation.ts`
> **E2E Specs**: `specs/pages/design-console/record-refs-in-row-templates.spec.ts`
> **Decision**: ADR-022 amendment A3 (the specimen bound), ADR-024 (the design system this documents)

---

## Overview

[`specimen.subject`](specimen-subject.md) turns ninety kit pages into one, by taking its type from the **route**. This is the other axis: a card **index**, where one declaration draws one specimen per row of a read endpoint.

```yaml
pages:
  - name: Kit
    path: /kit
    components:
      - type: list
        dataSource:
          system: { endpoint: /api/admin/schema/component-types, rowsKey: items }
        children:
          - type: specimen
            subject:
              type: $record.type
```

Both are the same trade — the page count becomes a property of the **data** rather than of the config — and the second is what a `/ui-kit` landing page, a token table, and a Foundations page are each made of.

### Every string leaf is substituted

`$record.*` is substituted in every string leaf of a component: its `props`, `content`, `dataSource` filters and `children`, and its **typed** fields — `specimen.subject.type`, `swatch.token`, `badge.foreground` — for DB rows and system rows alike, as `$param` is. A field added later is covered by omission rather than by remembering.

### A reference with no row is refused at boot

A `$record.<field>` reference at any string leaf requires a **record-binding ancestor** — some component above it (or the component itself, or the page via `dataSource` / `collection` / `contentDir`) that binds a record. Outside one, nothing would ever expand the component, so the config is refused.

The walk is the one `visibility.record` uses (`record-binding-walk.ts`), so the two rules agree about which pages bind.

**Self counts here, where `visibility.record` requires a proper ancestor**, and the difference is real rather than an inconsistency. Visibility is decided _before_ a component's own source resolves, so a component cannot gate itself on the record it is about to fetch. A `$record.` value is substituted _after_: a rows binding substitutes its own per-row template — a table's `columns[].actions[].url` is exactly that shape and is interpolated per row by the island — and a `mode: 'single'` binding substitutes the component it sits on.

### A `$record.` value defers every decode-time check on it

Two rules test a value against a table the config declares: the easing resolver behind `swatch variant: curve`, and the specimen catalogue. A field whose value is **wholly** a `$record.<field>` reference has no value yet — it names a column of a row that does not exist until the template is expanded — so running either test at boot would compare the literal text `$record.type` against the catalogue and refuse every row template before one was written.

Both therefore stand down, exactly as the subject rule stands down for `$param.<name>`, and for the identical reason: the value is not a config fact. A string that merely **contains** a reference (`ease-$record.name`) is a template, and every other check applies to it.

### An undrawable row is reported in place, never a page-wide 404

What replaces the deferred check is a test at **row-expansion** time on the resolved value, answered by the component's own refusal rendering — the specimen frame's `data-design-specimen-state`, the swatch's silence where a token does not resolve.

This is deliberately _not_ the answer a `$param` subject gets. An unresolvable routed subject is the page's own 404, because a URL segment is one fact about one request. A row is one of many: blanking an index because its eleventh row names an undrawable type loses the ten that were fine, and tells the reader nothing about which row was wrong.

---

## US-PAGES-DESIGN-CONSOLE-RECORD-REFS-IN-ROW-TEMPLATES: A Card Index Built From One Declaration

**As a** developer or operator documenting a Sovrium app,
**I want to** declare one component whose typed fields come from the row it is expanded from,
**so that** a kit index, a token table and a foundations page are row templates over data rather than hand-written builders — and a type added to the catalogue gains its card without anyone editing config.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DESIGN-PRIMITIVES-017 | One specimen declaration should draw one specimen per row, of the type its own row names | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-018 | A `$record.` reference with no row to resolve it should be refused at BOOT, named        | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-019 | An undrawable resolved subject should be reported in its own row, not 404 the page       | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-020 | A swatch and a contrast badge should take their values from the row too                  | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-021 | A subject naming an axis should draw one cell per value, each drawn IN it                | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-022 | An axis with no subject to apply it to should be refused at BOOT                         | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-024 | `$record.*` substitutes into a NESTED prop leaf, at parity with `$param`                 | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-025 | A record-supplied style value cannot smuggle an external reference into a declaration    | ✅     |

### Implementation References

- **The decode rule**: `src/domain/models/app/pages/record-reference-validation.ts`, over the shared walk in `record-binding-walk.ts`
- **The deferral**: `isRecordFieldRef` in `substitute-record-vars.ts`, read by `design-console-component-validation.ts` so the easing and catalogue tests stand down on a wholly-referential value
- **The substitution**: `src/presentation/render/resolve/record-template-substitution.ts`, at parity with `resolvePageRouteParams`
- **The specimen pass ordering**: a `$record.` subject is resolved after the rows are expanded (`specimen-subject-resolver.ts`)
- **The axis triple**: `subject.variant` / `size` / `state` are applied by `catalogSpecimenInAxes`, which writes each onto the field it belongs to and merges a state's real attribute or its paint. The axis VALUES are checked there too, not at decode
- **The per-row refusal**: an unknown, excluded or refused resolved type renders that row's `data-design-specimen-state` rather than answering 404 for the page

---

## Nested props (`-024`, `-025`)

`$record.*` reaches a nested prop too: `style: { width: '$record.value' }` gives each row its own measurement, so a spacing ladder or a per-row width is a row template. The rule is the one `$param`, `$query` and `$app` follow: every string leaf.

A style value taken from a record is held to the rule `className` follows: a value containing `url(`, `image-set(`, `attr(` or `expression(` is not written into the declaration (`-025`).
