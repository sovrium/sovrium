# Design System — `rich-text-editor`

> **Feature Area**: Design System — the UI kit's formatted-text control
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/rich-text-editor.ts`
> **E2E Spec**: `specs/design-system/component-types/form-controls/rich-text-editor.spec.ts`
> **Decision**: [DEC-025](../../../../decisions.md) — customization through the
> design block only; the component ships finished

---

## Overview

`rich-text-editor` is the formatted-text
control: the editor of a `rich-text` field, addressed as a page component.

The Tiptap editor of a `rich-text` field is drawn inside a form bound to a table
and in a grid's cell popover. This type offers it anywhere else: on a page that
composes its own form, beside a record, in a template. It is a WRAPPER: the same
chunk, the same toolbar, the same slash menu,
the same character counter, addressed by a component rather than derived from a
column.

The category's v1 token STYLING contract stays in
[`../form-controls-gaps.md`](../form-controls-gaps.md). This file carries
`rich-text-editor`'s own behavioural claims, on the precedent `swatch` set when
it moved its criteria to
[`../../../pages/design-console/primitives.md`](../../../pages/design-console/primitives.md)
rather than into the styling contract it does not make.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RICH-TEXT-EDITOR: formatted text, outside a table-bound form

**As a** schema author,
**I want to** place the rich-text editor on any page and choose which formatting
actions it offers,
**so that** a page composing its own form gets the same editor a record form
gets, without binding a table to reach it.

### It carries no submit control, and that is what makes it catalogable

A bare editor, never a form. The kit page draws every catalogued type inside a
preview frame, and ADR-022 A3 clause 2 says a preview frame may carry no write
path — which is why `form` is refused from the catalogue outright
(`EXCLUDED_TYPES` in `catalog.ts`), in both its static and its table-bound mode.
An editor shipping its own Save button would have to join it, and the type would
then be catalogued only to be refused.

So the value
goes into a hidden input under the declared `name` and whatever form encloses it
submits it, exactly as `input` does — and `-003` asserts the absence of any
submit control, while `-004` asserts the hidden input stays in step with what is
typed.

### `toolbar` is a CLOSED vocabulary here and an open one on the field

`RichTextFieldSchema.toolbar` is `Array(String)` and stays that way: it ships,
apps declare it, and narrowing a shipped open field is a breaking change for a
gain nobody asked for. A NEW component type has no such history, and closing it
buys something specific — the design console's Configuration table is generated
from the schema, so a closed union publishes the twelve real actions where an
open string publishes the word "string". A vocabulary a reader cannot see is a
vocabulary they guess at.

This is the opposite call from [`code-editor`](code-editor.md)'s `language`, and
deliberately so: an unknown toolbar ACTION does nothing at all and is a typo,
while an unknown language still edits text.

The engine renders the buttons in ITS fixed order regardless of how the config
lists them, so `toolbar` selects which actions exist rather than where they sit.
`-002` declares them reversed and asserts they do not come back reversed; a test
declaring them in engine order could not tell that promise from a renderer that
simply echoes the array.

Omitting `toolbar` gives the default six — bold, italic, heading, list, link,
code-block — which is what the field editor already ships. `[]` is not the same
statement and is legal: a toolbar-free editor, where the slash menu is the only
way to reach a block action.

### Configuration

```yaml
components:
  # The default six actions, submitted by whatever form encloses it
  - type: rich-text-editor
    label: Notes
    name: notes
    value: $record.notes
    placeholder: Describe the request for the Lyon site…

  # A narrowed toolbar with a counter, and a bucket for pasted images
  - type: rich-text-editor
    label: Summary
    name: summary
    toolbar: ['bold', 'italic', 'link', 'image']
    maxLength: 2000
    imageBucket: attachments
```

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                                                       | Status |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-001          | Offers the default six actions when no toolbar is declared                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-002          | Renders a declared toolbar in the engine's order, not the config's                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-003          | Carries no submit control of any kind                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-004          | Keeps the submitted value in step with what is typed                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-005          | Draws the counter only when a limit is declared, and refuses keystrokes at it                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-006          | Keeps emphasis legible when the scheme flips                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-007          | Signals the character limit rather than only enforcing it                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-008          | Mounts without warning about a duplicate extension                                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION   | Rollup consolidating the five criteria into one workflow: an author places a formatted-text control on a page                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION-2 | Rollup: emphasis stays legible in both schemes                                                                                  | ⏳     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-009          | Prints its placeholder inside the editing area, not over its toolbar                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-010          | Inserts the block a reader picks out of the slash menu                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-REGRESSION-3 | Rollup for the prompt and the menu: a reader is prompted below the toolbar and reaches a block from the menu the prompt names   | ⏳     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-011          | Frames the editor as shadcn/ui's Input Group, its toolbar an addon of named ghost toggles parted by separators, under one label | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-012          | Marks an action that is on as pressed and paints it on the muted surface                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RICH-TEXT-EDITOR-013          | Rings its frame in the ring colour while the body has focus, and not before                                                     | ✅     |

> The placeholder is printed inside the body box, below the toolbar (`-009`). A click on an entry of the slash menu inserts its block, as Enter does (`-010`).

### On the shadcn/ui anatomy (`-011` … `-013`)

Tiptap stays; the frame around it is shadcn/ui's Input Group in its column form. The toolbar is an `input-group-addon` at the top of the group, made of `toggle`s in the ghost variant and small size — each a glyph named by its `aria-label` — with a vertical `separator` between groups of actions; the field carries one label, not one per render path (`-011`). An action that is on for the selection is marked `aria-pressed="true"` and sits on the muted surface; one that is off does not (`-012`). The body takes the textarea's padding, and while it has focus the frame is edged in the ring colour with the soft focus ring around it (`-013`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/rich-text-editor.ts`
  — including `RichTextActionSchema`, the twelve formatting actions
- **Island**: `src/presentation/islands/parts/rich-text-editor-field/`,
  mounted as `data-island="rich-text-editor"` — parts `data-rte-body`,
  `data-rte-action`, `data-rte-count`
- **Catalogue exclusions**: `EXCLUDED_TYPES` in
  `src/domain/models/app/pages/components/component-types/catalog.ts` — the list
  this type stays off by carrying no write path
- **Related**: [`code-editor`](code-editor.md) (its twin, and the opposite call
  on an open vocabulary), [`textarea`](../form-controls-gaps.md)

---

## Known gap — the States section on this type's console page

This type's console page asserts four states above four identical specimens: the
type accepts none of the props the page writes (`disabled`, `readOnly`, `invalid`),
per [DEC-136](../../../../decisions.md).
