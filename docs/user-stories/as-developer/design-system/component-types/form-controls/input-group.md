# Design System — `input-group`

> **Feature Area**: Design System — the UI kit's qualified-input primitive
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/input-group.ts`
> **E2E Spec**: `specs/design-system/component-types/form-controls/input-group.spec.ts`
> **Decision**: [DEC-025](../../../../decisions.md) — customization through the
> design block only; the component ships finished

---

## Overview

`input-group` is the qualified-input primitive:
an input with a leading addon, a trailing addon, or an attached control.

A `€` before an amount or a `kg` after a weight is drawn beside the value, never
inside it: a sign typed into the value would put the currency in the record.

The category's v1 token STYLING contract stays in
[`../form-controls-gaps.md`](../form-controls-gaps.md). This file carries
`input-group`'s own behavioural claims, on the precedent `swatch` set when it
moved its criteria to
[`../../../pages/design-console/primitives.md`](../../../pages/design-console/primitives.md)
rather than into the styling contract it does not make.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-INPUT-GROUP: an input and what qualifies it, as one control

**As a** schema author,
**I want to** attach a unit, a scheme or a control to an input and have the pair
read and behave as one box,
**so that** a reader sees a single field rather than two elements sitting near
each other, and the `€` never reaches the record.

### The seam is the component

An addon is not decoration on the box, it CHANGES the box. The pair shares one
border, one radius, one height and one focus ring, or the seam shows. On
shadcn/ui's InputGroup anatomy that agreement has a single owner: the group box
(`data-slot="input-group"`) draws the border, the radius and the focus ring, the
addons (`data-slot="input-group-addon"`, `data-align="inline-start"` /
`"inline-end"`) and the input (`data-slot="input-group-control"`) sit inside it
borderless, and the input is square.
Every one of those is a rule about the PAIR — which is why this is a type and
not `input.prefix`. Expressing it as a prop would put the pair's rules inside
the shape of one of its halves, and every renderer touching `input` would then
have to know about them.

Both halves of that agreement are computed values, and both are asserted:
`-002` places the addons adjacent with no gap on either side of the input, and
`-003` reads the radius and the border on the group box and a square,
borderless input inside it — in a group with an addon and in a bare one, so the
radius is shown to live on the box rather than to appear only when an addon is
attached. A group that satisfies neither is two elements that happen to sit
near each other.

### The addon is outside the input, so it is never submitted

`-001` asserts this on the submitted FORM value rather than on the DOM, because
"the addon is outside the input" is a statement about what gets sent — and a
renderer could satisfy every geometric assertion above while still prefilling
the box with the currency sign. `-004` is the accessibility half of the same
claim: the label binds to the input, never to an addon, because an addon is not
a control and must not be what a screen reader announces as the field.

### The three slots compose, and the action is a link

`prefix` (a unit, a currency, a scheme), `suffix` (a unit, a domain), and
`action` (an attached control at the end). Declaring more than one is legal and
draws them in that order — an author writing `https://` before and `.sovrium.com`
after is not doing anything the seam rules do not already cover.

Addons are inert by construction, which is what lets them be plain strings: a
unit label has no behaviour to declare. The action is a LINK with a required
`href`, for the reason [`description-list`](../display/description-list.md)
states at more length — a control that visibly does nothing is worse than no
control, and a clipboard action would need the delegated copy runtime, which is
scoped to code blocks.

### Configuration

```yaml
components:
  # A currency that qualifies the amount without being part of it
  - type: input-group
    label: Amount
    name: amount
    inputType: text
    prefix: €
    value: $record.amount

  # Both addons at once, on the seam rules the pair already carries
  - type: input-group
    label: Endpoint
    name: endpoint
    prefix: https://
    suffix: .sovrium.com
    placeholder: acme

  # An attached control, which is a link because it must always do what it says
  - type: input-group
    label: Share link
    name: share
    value: /s/design-system/7f3a
    action:
      label: Open
      href: /s/design-system/7f3a
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                       | Status |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-001          | Keeps the leading addon out of the input's submitted value                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-002          | Places the leading addon before the input and the trailing one after it, with no gap at either seam             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-003          | Draws one rounded box around the addon and the input, the input itself square                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-004          | Binds the label to the input, never to an addon                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-005          | Attaches the action as a link to its declared target                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION   | Rollup consolidating the five criteria into one workflow: an author qualifies a value with addons and a control | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-006          | Paints a leading mark at the size an icon is read at                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION-2 | Rollup for the leading-mark criterion: a reader can make out the mark leading a field                           | ⏳     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-007          | `inline-start` and `inline-end` addons sit before and after the control, outside its value                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-008          | `control: textarea` renders a multi-line control that keeps the group's name and value                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-009          | `block-start` and `block-end` addons sit above and below the control                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-010          | The action takes a button `variant` and `size`, and still opens its link                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION-3 | A support agent searches an order and writes a delivery note in grouped fields                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-011          | A search box draws its clear control in the muted ink rather than the browser's blue cross, and it still clears | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INPUT-GROUP-REGRESSION-4 | A reader clears a search box whose clear control wears the theme                                                | ⏳     |

> **A leading mark is painted at the size an icon is read at (`-006`).** An addon of words — a unit, a currency, a domain — sits one rung below the field it labels. A MARK is something the reader recognises rather than reads, so its floor is the system's icon size. The criterion separately holds the field itself at the step an ordinary `input` uses.

> **A search box's clear control belongs to no token.** A search-typed input (`inputType: search`) draws the browser's own clear control — in Chromium a blue cross — in every search box on a page, the one mark there the theme never reaches. The base layer owns it: it switches the native drawing off and paints the control in the muted ink (`--muted-foreground`, the foreground ink on hover), and the control still empties the field. The criterion reads the stylesheet rules rather than a computed style, because Chromium answers `getComputedStyle(input, '::-webkit-search-cancel-button')` with the input's own style whatever the page declares.

### Addons, a textarea control and a styled action

Reference: shadcn/ui Input Group

shadcn/ui's Input Group places addons on four sides of its control and can wrap a textarea as well as an input. The type offers `addons`, a list whose entries carry an `align` (`inline-start`, `inline-end`, `block-start`, `block-end`) and one of `text`, `icon`, `kbd` or `spinner`; `control: input | textarea` (default `input`); and a `variant` and `size` on the `action`, from the button's own scales. `prefix` and `suffix` are the inline shorthand. Like the prefix, an addon is never part of the submitted value.

An orders page using both:

```yaml
pages:
  - name: orders
    path: /orders
    components:
      - type: input-group
        label: Search orders
        name: q
        addons:
          - { align: inline-start, icon: search }
          - { align: inline-end, kbd: ⌘K }
      - type: input-group
        label: Message
        name: message
        control: textarea
        addons:
          - { align: block-end, text: 0 / 280 }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/input-group.ts`
- **Renderer**: `src/presentation/render/registry/interactive-components.ts` — parts
  `data-input-group-prefix`, `data-input-group-suffix`
- **Inner input contract**: `InputTypeSchema` in
  `src/domain/models/app/pages/components/form-controls.ts` — `inputType` is the
  same vocabulary `input` accepts, not a second one
- **Copy-runtime scope**: `[data-code-copy-scope]` in `PageBodyScripts.tsx` — why
  the attached control is a link rather than a clipboard button
- **Related**: [`input`](../form-controls-gaps.md), [`field`](../form-controls-gaps.md),
  [`description-list`](../display/description-list.md) (the same link argument)

---

## Known gap — the States section on this type's console page

This type's console page asserts four states above four identical specimens: the
type accepts none of the props the page writes (`disabled`, `readOnly`, `invalid`),
per [DEC-136](../../../../decisions.md).
