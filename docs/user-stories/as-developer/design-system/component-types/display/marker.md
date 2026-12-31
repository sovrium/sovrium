# Design System — `marker`

> **Feature Area**: Design System — the display primitive for an inline note inside a thread or a list
> **Schema**: `src/domain/models/app/pages/components/component-types/display/marker.ts`
> **E2E Spec**: `specs/design-system/component-types/display/marker.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Marker

---

## Overview

A conversation is not only turns. "Léa joined the thread", "Yesterday", "Status changed to Resolved", "Generating a reply…" are lines between the turns that belong to no speaker. Drawn as a `text`, they read as a message nobody sent; drawn as a `separator` with a label, they cannot carry an icon, a link or a live announcement. `marker` is that inline note.

It is one of the four conversation primitives (`attachment`, `marker`, `message`, `message-scroller`) offered as standalone types.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-MARKER: an inline note between the turns

**As a** schema author,
**I want to** place a short status, system line or labelled break inside a thread or a list,
**so that** a reader tells events and dates apart from what people said, and hears an in-progress update when it changes.

### The words are the marker, the icon is decoration

`content` is required and is the marker's text (`-001`). `icon` draws a Lucide glyph before it, hidden from assistive technology: "Status changed to Resolved" says what happened, and a check mark beside it adds nothing a screen reader should repeat.

### Three drawings, one of them a break

`variant: default` is a quiet line of text; `border` frames it (`-005`); `separator` centres the text between two rules across the full width — the labelled-line drawing `separator.label` shares (`-002`). The criteria measure the drawing rather than reading a class: a `separator` marker spans its container and keeps its text in the middle.

### Live, and only when asked

`live: true` sets `role="status"`, so a screen reader announces the marker when its text changes — "Generating a reply…" becoming "Reply ready". The default sets no role (`-003`), because a dated break that announced itself on every load would be noise.

### A link when there is somewhere to go

`href` renders the marker as a link named by its content ("Opened from ticket #4821") (`-004`).

### Configuration

A fragment of a thread's `children`:

```yaml
- type: marker
  content: Yesterday
  variant: separator
- type: marker
  content: Léa Moreau joined the thread
  icon: user-plus
- type: marker
  content: Generating a reply
  live: true
- type: marker
  content: Opened from ticket 4821
  href: /tickets/4821
  variant: border
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                  | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-MARKER-001        | A marker prints its `content`, and its `icon` is drawn before the text and hidden from assistive technology                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MARKER-002        | `variant: separator` spans the width of its container and keeps its text centred                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MARKER-003        | `live: true` gives the marker `role="status"`, and a marker without it carries no status role                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MARKER-004        | `href` renders the marker as a link whose accessible name is its content                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MARKER-005        | `variant: border` draws a visible border, where the default marker draws none                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MARKER-REGRESSION | A support thread shows a dated break, a join notice, a live status and a link back to its ticket, each read for what it is | ✅     |

### Implementation Notes

- **Measured drawings.** `-002` and `-005` read boxes and computed border widths; the redesign restyles the marker, and these are the shapes it must keep.

### Implementation References

- **Related**: [`message`](./message.md), [`message-scroller`](../layout/message-scroller.md)
