# Design System — `message-scroller`

> **Feature Area**: Design System — the layout primitive that frames a conversation and scrolls it
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/message-scroller.ts`
> **E2E Spec**: `specs/design-system/component-types/layout/message-scroller.spec.ts`
> **API Routes**: `GET /api/tables/:tableId/records/:recordId/link-previews`, `GET /api/tables/:tableId/records/:recordId/link-previews/:previewId`
> **Wire contract**: `src/domain/models/api/tables/link-previews.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Message Scroller

---

## Overview

A conversation is read from the bottom: the latest turn is the one a reader came for, and the older ones are above it, out of the way. A plain `scroll-area` opens at the top, so a thread of forty turns opens on the first one and the reader scrolls past thirty-nine to reach the reply. `message-scroller` is the frame that opens where a conversation is read, holds only conversation content, and announces what is added to it.

It is one of the four conversation primitives (`attachment`, `marker`, `message`, `message-scroller`) offered as standalone types. It is an island: it measures and positions its scroll on the client.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT-MESSAGE-SCROLLER: a conversation's scroll frame

**As a** schema author,
**I want to** frame a list of turns and inline notes in a fixed-height region that opens at the latest turn,
**so that** a reader lands on the end of the conversation and a screen reader hears turns as they are added.

### A log, of a fixed height

The frame fills a box of the declared `height` (required: a scroll frame with no height grows with its content and never scrolls) and its content scrolls inside it (`-001`). The content is a `role="log"` region with `aria-relevant="additions"` — the ARIA role for a sequence where new entries are appended and old ones keep their place.

### It opens at the end, unless told otherwise

`defaultScrollPosition: end` (the default) opens scrolled to the bottom, with the latest turn in view and the first one scrolled out (`-002`); `start` opens at the top, for a transcript read from its beginning (`-003`). `last-anchor` and `anchorPeek` (open at the last anchored turn, with a peek of the turn above it) and `autoScroll` (follow new output as a live island appends it) are part of the key set; `autoScroll` is observed with the bound frame (`-007`).

### Only turns and notes inside

`children` takes `message` and `marker` only. A `table` or a `form` inside a conversation frame is a page in the wrong place, so any other child is refused at validation with the two accepted types named (`-004`); a frame without `height` is refused naming the key (`-005`).

### Configuration

A fragment of a page's `components`:

```yaml
- type: message-scroller
  height: 420px
  children:
    - type: marker
      content: Yesterday
      variant: separator
    - type: message
      author: Léa Moreau
      timestamp: '2026-10-11T16:02:00Z'
      children:
        - type: bubble
          content: Can the September invoice be split in two?
    - type: message
      author: Support
      align: end
      timestamp: '2026-10-12T09:20:00Z'
      children:
        - type: bubble
          content: Yes, two invoices are on their way.
```

### Bound to a table (`-006` .. `-010`)

A channel's messages live in a table, so the frame binds one: `dataSource` is the shared data-source shape (`table`, `filter`, `sort`, `refreshMode`), and the frame's existing `children` become the anatomy of one turn, drawn once per record and resolving `$record.<field>` — the `message` and its `bubble` an author already writes, rather than a second, poorer item vocabulary. `authorField` names the `user` field holding who wrote each record: the reader's own turns sit at the end side and consecutive turns of one author share one name (`-009`). `dayField` names the date the frame splits days on, a date marker opening each day (`-008`). With `refreshMode: realtime` a record another reader creates is added without a reload, and the frame follows it only for a reader who was already at the end (`-007`). The frame follows the reader's read rules: a record the reader may not read is absent, exactly as from the records API (`-010`).

```yaml
type: message-scroller
height: 60vh
autoScroll: true
props: { id: channel-feed }
dataSource:
  table: messages
  filter:
    - { field: channel, operator: eq, value: $param.id }
  sort:
    - { field: created_at, direction: asc }
  refreshMode: realtime
authorField: author
dayField: created_at
children:
  - type: message
    timestamp: $record.created_at
    replies: true
    children:
      - type: bubble
        content: $record.body
        linkPreviews: true
```

The turns are drawn on the server, under the records list's read gate (`-006`, `-010`), with the day markers, the reader's side and the author runs only a pass over the whole conversation sees (`-008`, `-009`); the frame draws them again from the server when its table changes (`-007`). A composer that posts into the frame is the `form` story's (`APP-PAGES-FORM-FORMREF-008` .. `-014`).

### The reply summary (`-011`, `-012`)

`replies: true` on the turn template draws under each turn the summary of its record's comment thread: how many replies, the pictures of the last three people who replied, and when the last reply came; opening it shows the thread in a sheet. A turn with no reply draws nothing. The count is read when the frame is drawn.

### Link previews (`-013` .. `-015`)

A browser cannot read another site's metadata, so the server does, and no route takes an address: when a record is stored, the server reads the addresses its text holds, in the background, through the one guarded outbound fetch, and caches the parsed title, description, site name and picture by normalised address — 24 hours for a page read, one hour for a failure. A page view only reads that cache; an address not read yet draws no card. The picture is fetched once, checked to be an image under the size cap, and served from the app's route for that message (`/api/tables/{table}/records/{id}/link-previews/{previewId}`), so the reader's browser never contacts the other site (`-013`).

The guard refuses a private, loopback, link-local or metadata address on the first request and on every redirect hop (`-014`). The specs observe that through the mock server's log, with the guard's opt-out blanked and a public-looking name proxied to the mock server, the harness `specs/security/outbound-ssrf-surfaces.spec.ts` uses.

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                                                                                            | Status |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-001        | The frame takes the declared `height`, scrolls its content inside it, and exposes it as a `log` announcing additions                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-002        | By default the frame opens at the end: the latest turn is in view and the first is scrolled out                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-003        | `defaultScrollPosition: start` opens the frame at the first turn                                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-004        | A child that is neither a `message` nor a `marker` is refused at validation, and the message names both accepted types                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-005        | A frame with no `height` is refused at validation, and the message names `height`                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-006        | Bound to a table with `dataSource`, the frame draws one turn per readable record of its filter, in its sort (oldest first, the latest at the end), its children being the anatomy of one turn        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-007        | With `refreshMode: realtime`, a record another reader creates is added without a reload; the frame follows it only for a reader already at the end                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-008        | With `dayField`, separate the messages of two days with a date marker, between the last turn of one day and the first of the next                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-009        | With `authorField`, the reader own turns sit at the end side, and consecutive turns of one author print the name once                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-010        | A record the reader may not read is absent from the frame, exactly as from the records API                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-011        | A turn with `replies: true` draws, under it, the reply count of its comment thread, the last three repliers pictures and the last reply time; a turn with no reply draws no summary                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-012        | Opening the reply summary shows the comment thread in a sheet, without leaving the page                                                                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-013        | A bubble with `linkPreviews: true` draws a card for a public address in its text: the page title, description and site name, and a picture served from the app own route, never from the third party | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-014        | A loopback, metadata or private address, as a first request or as a redirect hop, is never fetched and draws no card                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-015        | A page is read once for every message holding its address, whatever the spelling of its host or its fragment                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-REGRESSION | A reader opens a long support thread on its latest reply, and a transcript from its first line                                                                                                       | ✅     |

### Implementation Notes

- **Measured scroll.** `-002` and `-003` compare `scrollTop` to the frame's scroll range and check which turn intersects the frame, so a frame that only looks scrolled fails.
- **Dependency.** The island uses `@shadcn/react`.
- **Not covered by a criterion:** `last-anchor` and `anchorPeek`. `autoScroll` is observed with the bound frame (`-007`).

### Implementation References

- **Related**: [`message`](../display/message.md), [`marker`](../display/marker.md)
