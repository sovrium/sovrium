# Design System — `code-editor`

> **Feature Area**: Design System — the UI kit's source-text control
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/code-editor.ts`
> **E2E Spec**: `specs/design-system/component-types/form-controls/code-editor.spec.ts`
> **Decision**: [DEC-025](../../../../decisions.md) — customization through the
> design block only; the component ships finished

---

## Overview

`code-editor` is the source-text control:
CodeMirror with one grammar, a gutter and a bounded height, reachable from a
page instead of only from a form bound to a `code` column.

It is the twin of [`rich-text-editor`](rich-text-editor.md) and the same wrapper
argument applies — same chunk, same grammars, addressed by a component rather
than derived from a column.

The category's v1 token STYLING contract stays in
[`../form-controls-gaps.md`](../form-controls-gaps.md). This file carries
`code-editor`'s own behavioural claims, on the precedent `swatch` set when it
moved its criteria to
[`../../../pages/design-console/primitives.md`](../../../pages/design-console/primitives.md)
rather than into the styling contract it does not make.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CODE-EDITOR: source text, outside a table-bound form

**As a** schema author,
**I want to** place a syntax-highlighted text control on any page, in the
grammar the value is written in, at a height that does not make the page settle
twice,
**so that** a formula, a snippet or a JSON blob is edited or read where it
belongs, without binding a table to reach the editor.

### It is emphatically NOT a config editor

This type edits a VALUE — a formula, a snippet, a JSON blob a record holds — and
carries no submit control at all. Editing the config itself belongs to paid Cloud
(ADR-020 D3).

That distinction is the whole reason it can be catalogued:
ADR-022 A3 clause 2 says a preview frame may carry no write path, and the kit
page draws every catalogued type inside one. The argument is identical to
`rich-text-editor`'s and is stated there in full; `-004` asserts it here on this
type's own island, because a rule with coverage on only one of its callers goes
quiet on the other without anything turning red.

### `language` stays an open string, and that is the honest shape

Eleven grammars ship — `javascript`, `typescript`, `jsx`, `tsx`, `json`, `html`,
`css`, `sql`, `markdown`, `python`, `yaml`. Anything else is not an error, it is
plain text, which is a real and reasonable thing to ask for; a closed union
would refuse a config that works. This is the opposite call from
`rich-text-editor.toolbar`, and deliberately: an unknown toolbar ACTION does
nothing at all and is a typo, while an unknown LANGUAGE still edits text. The
eleven live in `examples`, so the console publishes them without pretending the
twelfth is refused.

`-003` asserts both halves in one test — a known grammar colours its keywords,
an unknown one leaves the same source uncoloured and intact. Asserting only the
first would leave the open string looking like an oversight.

### The box is reserved before the grammar loads

The editor grows with its content between `minLines` and `maxLines`, and scrolls
past the maximum. Reserving the minimum is what stops a form settling twice as
its editors load, so `-006` asserts the reserved height rather than the rendered
one. An inverted pair is refused at boot in `component-xor-rules.ts`, because the
two keys bound the same box from opposite sides and the schema cannot relate two
sibling keys.

`readOnly` is not `disabled`: the text stays selectable and copyable, the gutter
dims rather than the whole box, and no cursor or active-line highlight is drawn
— because a snippet a reader is meant to copy must not read as unavailable.
`lineNumbers` is on by default and worth turning off for a one-line expression,
where a gutter reading "1" is noise.

### Configuration

```yaml
components:
  # A one-line expression: no gutter, because a gutter reading "1" is noise
  - type: code-editor
    label: Formula
    name: formula
    language: javascript
    value: $record.formula
    lineNumbers: false

  # A snippet a reader copies rather than edits
  - type: code-editor
    label: Example config
    language: yaml
    readOnly: true
    tabSize: 2
    minLines: 5
    maxLines: 20
    value: |
      tables:
        - name: invoices
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                           | Status |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-001          | Draws one gutter row per line by default                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-002          | Drops the gutter when line numbers are turned off                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-003          | Highlights a known grammar and leaves an unknown one plain                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-004          | Carries no submit control of any kind                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-005          | Refuses edits when read-only while keeping the text reachable                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-006          | Reserves the height its minimum asks for                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-007          | Paints its own surface from the scheme, not from the library default                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-008          | Draws an existing tab at the declared indent width                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-REGRESSION   | Rollup consolidating the six criteria into one workflow: an author places a code control on a page  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-REGRESSION-2 | Rollup: the editor’s own surface follows the scheme                                                 | ⏳     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-009          | Frames the editor as shadcn/ui's Input Group and writes its line numbers in the muted foreground    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-010          | Rings its frame in the ring colour while the editor has focus, and not before                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-EDITOR-011          | Lays a read-only editor on the muted ground at half strength, and keeps an editable one on the card | ✅     |

### On the shadcn/ui anatomy (`-009`, `-010`)

CodeMirror stays; the frame around it is shadcn/ui's Input Group, the text is set in the mono face at the small size, the gutter lies on a translucent muted surface with its line numbers in the muted foreground (`-009`), and a read-only editor lies on the same muted surface (`-011`, see below). While the editor has focus the frame is edged in the ring colour with the soft focus ring around it (`-010`).

### Which ground is the contract (`-007`, `-011`)

**The contract:** an **editable** editor lies on the **card** (`-007`). A **read-only** editor lies on **`muted` at half strength**, shadcn's `bg-muted/50` — the ground a code block a reader copies from lies on, and the same surface as the gutter. It is read on `.cm-editor`, where the reader sees it, not on the frame. `-011` also holds the editable editor on the card as its control.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/code-editor.ts`
- **Island**: `src/presentation/islands/parts/code-editor-field/`, mounted as
  `data-island="code-editor"`. Some assertions address CodeMirror's own
  `.cm-gutters` / `.cm-line` / `tok-*` classes deliberately — "line numbers" IS
  the gutter CodeMirror draws, and a `data-*` alias over it would let a renderer
  satisfy the attribute while mounting no editor
- **Cross-key refusal**: `src/domain/models/app/pages/components/component-types/component-xor-rules.ts`
  — `maxLines` below `minLines`
- **Related**: [`rich-text-editor`](rich-text-editor.md) (its twin, and the
  opposite call on a closed vocabulary), [`code-element`](../content.md)

---

## Known gap — the States section on this type's console page

This type's console page asserts four states above four identical specimens: the
type accepts none of the props the page writes (`disabled`, `readOnly`, `invalid`),
per [DEC-136](../../../../decisions.md).
