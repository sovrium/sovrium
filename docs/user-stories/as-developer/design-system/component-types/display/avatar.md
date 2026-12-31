# Design System — `avatar`

> **Feature Area**: Design System — the UI kit's identity primitive
> **Schema**: `src/domain/models/app/pages/components/component-types/display/avatar.ts`
> **E2E Spec**: `specs/design-system/component-types/display/avatar.spec.ts`
> **Decision**: [DEC-025](../../../../decisions.md) — customization through the
> design block only; the component ships finished

---

## Overview

`avatar` is the identity primitive: a person or
a record as a picture, initials, or a stack of them.

The fallback chain is the capability: a row whose photo column is null shows
initials, never a broken-image box.

The category's v1 token STYLING contract stays in
[`../display.md`](../display.md). This file carries `avatar`'s own behavioural
claims.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-AVATAR: a person or a record, drawn as an identity

**As a** schema author,
**I want to** place an avatar bound to a record and have it stay readable when
the photo is missing, and to collapse a list of people into one stack,
**so that** a directory, a comment thread and an assignee column all show who
someone is without me writing a fallback or an overlap rule per page.

### The fallback chain is the feature

`src` → `initials` → initials derived from `label` → an empty disc. Each rung
exists because the one above it can be absent at RENDER time rather than at
decode time: a photo column is null for most rows and a name column is not. The
derivation — `Ada Lovelace` → `AL` — is what earns the type its place over a
sized `image`, and it is asserted as text the config never contained, so a
renderer that resolved nothing cannot pass.

### `items` makes it a group, and the rest goes inert

Declaring `items` draws the stack, and the single-avatar keys are then read per
member. That is INERT rather than refused, per the rule
`component-xor-rules.ts` states: a refusal is for a key whose presence makes an
author's WORK vanish, not for one that merely goes unread.

`label` is the exception — on a group it names the STACK, because four discs are
one thing to a reader and four to the DOM.

### The size ladder is three rungs, and they are measured

`sm` 24px, `default` 32px, `lg` 40px, square at every rung. A free pixel value is
not offered: the status dot, the overlap offset and the initials type step are all
derived from the box, so an arbitrary size makes each of them a rounding
decision the author never sees. `-007` measures all three, because a size
vocabulary nothing measures is one that has already drifted.

### The parts carry shadcn/ui's names

Reference: shadcn/ui Avatar

The anatomy is shadcn/ui's, read off `data-slot`: a single avatar's root is
`avatar` and states its rung of the ladder in `data-size`; the picture is
`avatar-image`, the initials `avatar-fallback`, the presence dot `avatar-badge`.
A group is `avatar-group`, each member an `avatar` in its own right, and the
overflow disc `avatar-group-count`. The `data-avatar-*` part names stay beside
them: the new names are added, never swapped in, so nothing that already reads
the old ones goes blind.

### Configuration

```yaml
components:
  # A record's owner: photo when there is one, initials when there is not
  - type: avatar
    src: $record.photo
    label: $record.owner
    size: default

  # The reviewers on a request, collapsed past the third
  - type: avatar
    label: Reviewers
    max: 3
    items:
      - { label: Ada Lovelace }
      - { label: Grace Hopper }
      - { label: Alan Turing }
      - { label: Katherine Johnson }

  # Presence, drawn only because it was declared
  - type: avatar
    label: Ada Lovelace
    status: online
    size: lg
```

### A group read from records (`-009`..`-013`)

An event page shows who is coming: five faces and "+12". A group's members come from exactly one of three places: `items` written in the config, `dataSource` with `userField` (one person per row of a join table, such as an event's attendances filtered by the page's record), or `users` (a multi-person `user` field of the bound record, with no join table). The two bound forms draw each person from her account — her picture, else her initials, her name as the disc's accessible name and its tooltip — and draw a person once even when two rows name her. `max` and its "+N" disc work as for `items`.

The count is taken after the reader's read rules: an attendance she may not read is neither drawn nor counted, so "+N" never reveals a row she cannot see, and no hidden person's name reaches the page. `items`, `dataSource` and `users` are mutually exclusive, and a `dataSource` needs its `userField`; each mistake is refused when the config loads.

```yaml
components:
  # The attendees of the event this page shows
  - type: avatar
    label: Attendees
    dataSource:
      table: attendances
      filter:
        - { field: event, operator: eq, value: $record.id }
    userField: attendee
    max: 5

  # The speakers the event names in its own multi-person field
  - type: avatar
    label: Speakers
    users: $record.speakers
    max: 3
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                             | Status |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-001        | Derives initials from the name when no picture and no initials are given, keeping the name as the accessible name                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-002        | Prefers declared initials over the derived ones                                                                                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-003        | Draws the picture when one is given, naming it from the label, and does not draw the initials rung beside it                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-004        | Draws a group as overlapping discs, one per member, under one accessible name for the stack                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-005        | Collapses past `max` into a disc counting the HIDDEN members, not the total                                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-006        | Draws a presence dot only when a status is declared                                                                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-007        | Draws the three sizes as three measurable boxes: 24 / 32 / 40 px square                                                                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-008        | Names its parts as shadcn/ui does: the root carries its size, and the picture, the initials, the presence dot, the group, each member and the overflow disc each name their part                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-REGRESSION | Rollup consolidating the eight criteria into one authoring workflow for avatar                                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-009        | A group bound to an event's attendances (`dataSource` and `userField`) draws the first `max` people from their accounts and a +N disc counting the rest, each person once even when two rows name her                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-010        | An attendance the reader may not read is neither drawn nor counted in the +N disc, and its person's name never reaches the page                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-011        | Each disc of a bound group names its person in a tooltip, on pointer hover and on keyboard focus                                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-012        | `users: $record.attendees` draws the people of a multi-person user field of the bound record, each from her account, with `max` and +N as for `items`                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-013        | A group declaring two of `items`, `dataSource` and `users`, or a `dataSource` without `userField`, is refused when the config loads, naming the keys                                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AVATAR-014        | A group bound to a table inside each row of a list draws that row's people from their accounts, with `max` and +N, and the page reads the groups of all its rows at once, so two rows cost the same statements as one | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/avatar.ts`
- **Renderer**: `src/presentation/render/registry/media-components.ts` — parts
  `data-avatar-image`, `data-avatar-initials`, `data-avatar-status`,
  `data-avatar-item`, `data-avatar-overflow`
- **Catalogue specimen**: `src/domain/models/app/design/catalog-specimens/content.ts`
  (a group of three, which `preview`'s `max: 2` criterion reads)
- **Related**: [`badge`](../interactive.md), [`list-item`](../display.md),
  [`comments`](../specialty.md)
