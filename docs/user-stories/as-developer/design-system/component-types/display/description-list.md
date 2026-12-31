# Design System — `description-list`

> **Feature Area**: Design System — the UI kit's summary primitive
> **Schema**: `src/domain/models/app/pages/components/component-types/display/description-list.ts`
> **E2E Spec**: `specs/design-system/component-types/display/description-list.spec.ts`
> **Decision**: [DEC-025](../../../../decisions.md) — customization through the
> design block only; the component ships finished

---

## Overview

`description-list` is the summary primitive: the
facts about one thing, each named, laid out as a list.

It is not `record-field`, and the difference is the reason both exist.
`record-field` draws ONE column of a bound record with that field's own
type-aware formatting; this draws a LIST of authored pairs, and the pairs are
ordinary text, so a detail may be `$record.amount`, a `$t:` lookup, or a literal.
"Render this field as the field it is" and "lay out these facts as a list" are
different questions.

The category's v1 token STYLING contract stays in
[`../display.md`](../display.md). This file carries `description-list`'s own
behavioural claims.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-DESCRIPTION-LIST: facts about one thing, each named

**As a** schema author,
**I want to** lay out a set of term-and-detail pairs as a real description
list, in either reading direction, without losing the pairing,
**so that** a summary panel beside a record announces "Amount — 4,120.00 €"
rather than six unrelated strings, and keeps its shape when one fact is missing.

### The element is the feature

The type emits a real `<dl>` with `<dt>`/`<dd>` pairs. That is not decoration.
A two-column `grid` of `text` components looks identical on screen and announces
six unrelated strings to a screen reader
— so the first criterion asserts the TAGS, not
the appearance.

An empty detail is legal and keeps its row, drawing the empty-value placeholder
rather than collapsing. A summary that silently drops a line leaves the reader
with no way to tell an absent fact from one that was never declared.

### `layout` changes the reading direction, not the markup

`rows` (default) puts the term left of the detail in a two-column grid;
`stacked` puts it above and flows the pairs as a responsive row of blocks. Both
emit the same `<dl>`, so the accessible pairing survives the switch — which is
exactly why the choice is a key here rather than two components, and why the
layout criterion asserts that switching the direction does not quietly trade the
tags away.

`dividers` follows from that: on by default under `rows`, where the rule is what
keeps a long list scannable, and unread under `stacked`, whose pairs are
separated by whitespace and would be cut in half by a horizontal rule.

### The action column is a link, deliberately

`items[].action` draws a control in a third column, and it takes a required
`href`. A clipboard action would need the delegated copy runtime, which is
scoped to code blocks (`[data-code-copy-scope]` in `PageBodyScripts.tsx`).
A link
is inert-free — it always does what it says — where a copy button with no
runtime behind it would be a control that visibly does nothing.

### Configuration

```yaml
components:
  # An invoice summarised beside the record it describes
  - type: description-list
    items:
      - term: Client
        detail: $record.client
      - term: Amount
        detail: $record.amount
      - term: Reference
        detail: $record.reference
        action:
          label: Open
          href: /records/invoices/$record.id

  # The same facts read top-to-bottom, for a narrow column
  - type: description-list
    layout: stacked
    items:
      - { term: Status, detail: Paid }
      - { term: Due, detail: '' }
```

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                                                                            | Status |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-001          | Emits a `<dl>` of `<dt>`/`<dd>` pairs in declaration order                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-002          | Keeps the `<dl>` markup when the layout stacks                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-003          | Keeps a row whose detail is empty                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-004          | Draws a row action as a link to its declared target                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-005          | Drops the row rules when dividers are turned off                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-006          | Keeps a row action inside the description list’s own grammar                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-REGRESSION   | Rollup consolidating the five criteria into one workflow: an author summarises a record                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-REGRESSION-2 | Rollup: a row action is valid description-list markup                                                                                                | ⏳     |
| APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-007          | Names its list, rows, terms, details and row action with shadcn/ui's part names, the terms in the muted foreground and a missing detail a muted dash | ✅     |

### On the shadcn/ui anatomy

Reference: no shadcn counterpart (the label and value rows of shadcn/ui's blocks); the row action is shadcn/ui Button

shadcn/ui has no description list; its settings and account blocks write the same rows by hand. `description-list` keeps its real `<dl>` and names each part (`-007`): the `<dl>` is `description-list`, each row's `<div>` is `description-list-item` (beside `data-description-row`), each `<dt>` is `description-list-term` and each `<dd>` is `description-list-detail`. A row is a two-column grid, the term taking one part and the detail two, 16 pixels apart, with 12 pixels above and below and a rule under every row but the last. The term is small text in the muted foreground; the detail is small text in medium weight in the foreground. A missing detail shows a dash in the muted foreground at normal weight, so an empty value never reads as a value. The row action stays a link inside its `<dd>` (`-006`), drawn as shadcn/ui's Button at its link variant and small size, and is named `description-list-action` beside `data-description-action`.

`layout: stacked` and `dividers: false` keep their meaning. No key changes.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/description-list.ts`
- **Renderer**: `src/presentation/render/registry/display-components.tsx` — the
  `<dl>` / `<dt>` / `<dd>` element contract is the addressable surface here, on
  the same reasoning `code-editor` addresses CodeMirror's own classes: a
  `data-*` alias over `<dt>` would let a renderer satisfy the attribute while
  emitting a `<div>`
- **Copy-runtime scope**: `[data-code-copy-scope]` in `PageBodyScripts.tsx` — why
  the row action is a link rather than a clipboard button
- **Related**: [`record-field`](../display.md), [`table`](../display.md),
  [`list-item`](../display.md)
