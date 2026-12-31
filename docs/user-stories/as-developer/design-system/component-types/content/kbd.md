# Design System — `kbd`

> **Feature Area**: Design System — the UI kit's keyboard-input primitive
> **Schema**: `src/domain/models/app/pages/components/component-types/content/kbd.ts`
> **E2E Spec**: `specs/design-system/component-types/content/kbd.spec.ts`
> **Decision**: [DEC-025](../../../../decisions.md) — customization through the
> design block only; the component ships finished

---

## Overview

`kbd` is the keyboard-input primitive: a key or
a chord, drawn as a keycap.

To document a shortcut, `code` would be the
wrong claim twice over. `code` says "this is source"; a keycap says "press
this" — different statements to a reader, and different elements to a screen
reader, since `<kbd>` is the one HTML has for input and nothing else in the kit
emits it. The code frame also carries a copy affordance, so documenting `⌘K`
with `code` offers to put `⌘` on the clipboard.

The category's v1 token STYLING contract stays in
[`../content.md`](../content.md). This file carries `kbd`'s own behavioural
claims.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT-KBD: a key or a chord, drawn as a keycap

**As a** schema author,
**I want to** print a shortcut as one keycap per key, with or without a joining
word,
**so that** a reader sees keys to press rather than a snippet to copy, and a
screen reader announces input instead of source.

### The chord is an array, not a string

`keys: ['⌘', 'K']` rather than `keys: '⌘K'`, because each cap is its own
element: the chip, its ground and its ink are per key. A string would
need a split rule, and every split rule is wrong for some shortcut — `+` is a
separator in `Ctrl+C` and a key in `Ctrl++`. Refusing to guess is what the array
buys, and `-001` asserts it by counting `<kbd>` elements rather than reading
text, because a renderer that joined the chord into one box passes any text
assertion.

### `separator` is TEXT between caps, never a cap

Declaring `separator: '+'` prints a plain `+` between the boxes. It is not a
key, so it is not in `keys` and it does not get a box. That is the distinction a
reader has to make at a glance, and it is exactly the one the split rule above
cannot make — hence `-002` asserts the `+` is readable in the chord AND that the
cap count did not go up. Omitting the separator leaves the caps adjacent with
the design's own gap, the convention on Apple keyboards and in most modern
documentation; `-003` pins that a single key draws one cap with no stray
joining character from a renderer that always interposes one.

### A key is a muted chip, in both schemes

A cap is shadcn/ui's key: a small chip on the muted ground with muted ink, and
no border at all. That quiet pairing is what separates a key from a badge, which
states a tone on the primary, secondary or destructive ground; a key states
nothing but "press this". `-004` reads it through the colour roles rather than
through a colour value — the ground binds `muted`, the ink binds
`muted-foreground`, and no edge has a width — in both schemes, because a cap
that loses its ground in dark mode is bare text in dark mode. An author who
recolours `muted` recolours every key, which is the customisation the roles
exist to carry.

### The parts carry shadcn/ui's names

Reference: shadcn/ui Kbd

A chord is a `kbd-group` and each cap a `kbd`, named on `data-slot`. The
separator keeps `data-kbd-separator` and gains no slot of its own: shadcn/ui
draws the joining text as plain text inside the group, which is the same
distinction `separator` already draws between a key and the text between keys.

### Configuration

```yaml
components:
  # The command palette, caps adjacent in the Apple convention
  - type: kbd
    keys: ['⌘', 'K']

  # A chord that says how its keys combine
  - type: kbd
    keys: ['Ctrl', 'C']
    separator: '+'

  # One key, one cap, no joining character
  - type: kbd
    keys: ['Esc']
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                        | Status |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-KBD-001        | Draws one `<kbd>` cap per key of a chord                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-KBD-002        | Prints the separator as text between the caps, never as a cap                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-KBD-003        | Draws a single key as one cap with no separator text                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-KBD-004        | Draws each cap as a borderless chip on the muted ground with muted ink, in both schemes                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-KBD-005        | Names a chord `kbd-group` and each cap `kbd`, as shadcn/ui does, while the separator stays text between the caps | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-KBD-REGRESSION | Rollup consolidating the five criteria into one workflow: an author documents a shortcut                         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/content/kbd.ts`
- **Renderer**: `src/presentation/render/registry/kbd-component.tsx` — the
  `<kbd>` element is the addressable surface, deliberately: a `data-*` alias
  over it would let a renderer satisfy the attribute while emitting a `<span>`,
  and the element IS half the type's reason to exist
- **Related**: [`code-element`](../content.md) (the type `kbd` is NOT),
  [`badge`](../interactive.md) (the shape it must not collapse into)
