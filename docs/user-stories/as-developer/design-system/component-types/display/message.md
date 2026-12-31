# Design System — `message`

> **Feature Area**: Design System — the display primitive for one turn of a conversation
> **Schema**: `src/domain/models/app/pages/components/component-types/display/message.ts`
> **E2E Spec**: `specs/design-system/component-types/display/message.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Message

---

## Overview

A turn of a conversation is a speaker, a moment and what was said. `message` is that turn as a type, for a support thread bound to a table or a page quoting an exchange: who said it, when, which side of the thread it sits on, and the surface — a `bubble`, an `attachment`, a `marker`, a `text` — that holds what was said.

It is one of the four conversation primitives offered as standalone types; `ai-chat` is composed from them.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-MESSAGE: one turn of a conversation

**As a** schema author,
**I want to** declare a turn of a conversation with its author, avatar, time and side of the thread, around the surface that holds what was said,
**so that** a reader follows who said what and when, in their own language and reading direction.

### The time is a `<time>`, in the reader's locale

`timestamp` is an ISO string and is rendered as a `<time>` whose `datetime` carries it unchanged, with its visible text formatted in the page's locale: a French page reads "12 oct." where an English one reads "Oct 12" (`-001`). A machine-readable instant behind a human-readable label is what lets a later live island regroup turns without parsing prose.

### `align` is logical, so a right-to-left page mirrors it

`align: start` (the default) sets the turn at the inline start of the thread and `align: end` at the inline end — the right in a left-to-right page (`-002`), the left in a right-to-left one (`-006`). shadcn's Message uses the same logical pair, and it is the reason `bubble.align` replaced a `side: left | right` pair that every RTL page would have had to invert by hand.

### Who said it

`author` is printed with the turn, and `avatar` draws the picture when `src` is given or the initials otherwise (`-003`). Consecutive turns by the same author are a group: the renderer prints the author once, on the first turn of the run, rather than above every line (`-004`). Grouping is a rendering rule, not a key.

### Header and footer

`header` and `footer` take component arrays drawn above and below the surface — a "Edited" marker above, reactions or attachments below (`-005`).

### Configuration

Two turns of a page's `components`, one per fence (the thread around them is a `message-scroller`):

```yaml
type: message
author: Léa Moreau
avatar:
  src: /avatars/lea-moreau.jpg
  initials: LM
timestamp: '2026-10-12T09:14:00Z'
children:
  - type: bubble
    content: The invoice for September is attached.
footer:
  - type: attachment
    name: invoice-2026-09.pdf
    description: PDF, 180 KB
```

```yaml
type: message
author: Support
align: end
timestamp: '2026-10-12T09:20:00Z'
children:
  - type: bubble
    content: Thanks, the payment is scheduled for Friday.
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                               | Status |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-001        | `timestamp` renders as a `<time>` carrying the ISO instant, its visible text formatted in the page's locale                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-002        | `align: end` sets the turn at the inline end of the thread and `start` at the inline start                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-003        | `author` is printed with the turn, and `avatar` draws the initials when no picture is given                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-004        | Consecutive turns by the same author print the author once, on the first turn of the run                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-005        | `header` is drawn above the surface and `footer` below it                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-006        | On a right-to-left page the two sides swap: a `start` turn sits on the right and an `end` turn on the left                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-REGRESSION | A reader follows an invoice exchange between a client and support, by speaker, side and time, in French and in a right-to-left language | ✅     |

### Implementation Notes

- **Joins `CONTAINER_TYPES`**: `children` is the surface.
- **Positions are measured.** `-002` and `-006` compare the turn's box to the thread's edges in both directions; no criterion reads a class.

### Implementation References

- **Related**: [`marker`](./marker.md), [`attachment`](../content/attachment.md), [`message-scroller`](../layout/message-scroller.md), [`avatar`](./avatar.md)
