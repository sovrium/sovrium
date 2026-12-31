# Island Theming — Specialty (Comments / Comment Count / Presence Indicator)

> **Feature Area**: Theming - Prebuilt Island Token Consumption
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
> **E2E Specs**: `specs/design-system/component-types/specialty/comments.spec.ts`, `specs/design-system/component-types/specialty/comment-count.spec.ts`, `specs/design-system/component-types/specialty/presence-indicator.spec.ts`

---

## Overview

The prebuilt social islands consume the design-system v1 default token layer so they render fully styled with **zero theme configuration**. A record-bound `comments` thread wraps itself in a designed surface (`bg-background-raised` + `border-border`) that recolors when an author supplies a `border` token. The frame is drawn by the SSR host — the element that exists before hydration, and therefore the one that must be styled on first paint — and the island mounted into it is deliberately frameless, so a hydrated thread shows one border rather than two nested identical ones. The `comment-count` island — the `comments` component in its `display: count` form — is an inline text label (`text-muted-foreground`); it carries no surface role, so its contract is a legible-label guarantee only — no exact-rgb recolor.

Both SSR placeholders only emit the `data-island=...` hydration marker when bound to a real `table` + `recordId`, so the schema binds the component to a table and record id.

---

## US-THEMING-ISLANDS-SPECIALTY-COMMENTS: Comments Thread Theming Guarantees

**As a** developer,
**I want to** drop a record-bound `comments` component onto a page and have its thread surface render fully styled and themeable,
**so that** the comment thread looks finished with zero theme config, and my author `border` token recolors the thread panel chrome without per-instance styling.

### Configuration

```yaml
design:
  colors:
    border: '#dc2626'
tables:
  - id: '1'
    name: posts
    fields:
      - id: 1
        name: title
        type: single-line-text
pages:
  - name: blog
    path: /
    components:
      - type: comments
        props:
          table: posts
          recordId: rec-1
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                              | Status |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-010 | Zero-config comments thread renders a styled, non-transparent surface (`bg-background-raised`), on whichever element carries the frame | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-011 | `design.colors.border` recolors the comments thread border (`border-border`), on whichever element carries the frame                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-012 | A hydrated comments thread draws exactly one frame, not one per render path                                                            | ✅     |

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/specialty/comments.spec.ts`

---

## US-THEMING-ISLANDS-SPECIALTY-COMMENT-COUNT: Comment Count Theming Guarantees

**As a** developer,
**I want to** drop a record-bound `comments` component in its `display: count` form onto a page and have its count label render legibly styled,
**so that** the count reads cleanly with zero theme config.

The count mounts the `comment-count` island behind a `data-component="comment-count"` marker.

### Configuration

```yaml
tables:
  - id: '1'
    name: posts
    fields:
      - id: 1
        name: title
        type: single-line-text
pages:
  - name: blog
    path: /
    components:
      - type: comments
        display: count
        props:
          table: posts
          recordId: rec-1
          format: '{count} comments'
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                    | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-COMMENT-COUNT-010 | Zero-config comment-count renders a legible, non-transparent label (`text-muted-foreground`) | ✅     |

> **Coverage note — comment-count retheme**: comment-count carries only a single text-color token (`text-muted-foreground`) and no canonical surface role (`bg-*` / `border-*` / `bg-primary`) that resolves to a single author hex — so it gets a DEFAULTS legibility guard + visual baseline, NOT a DEFAULTS+RETHEME exact-rgb pair like the surface-bearing islands.

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/specialty/comment-count.spec.ts`

---

## US-THEMING-ISLANDS-SPECIALTY-PRESENCE-INDICATOR: Presence Indicator Theming Guarantees

**As a** developer,
**I want to** enable page-level `presence: true` and have the presence indicator render fully styled and themeable,
**so that** the "who's viewing" affordance looks finished with zero theme config, and my author `primary` + `muted` colours recolor the online badge and the initials fill without per-instance styling.

### Configuration

```yaml
design:
  colors:
    primary: '#16a34a'
    muted: '#fde68a'
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: '1'
    name: tasks
    fields:
      - id: 1
        name: title
        type: single-line-text
pages:
  - name: tasks
    path: /tasks
    presence: true
    components:
      - type: table
        dataSource:
          table: tasks
```

An avatar only renders once the SSE `/api/realtime/presence` stream emits a user. The spec uses the proven harness (a `presence: true` page + `createAuthenticatedUser({ name })`): the authenticated visitor's own browser connection emits a presence entry for themselves, so an avatar named by them renders. The user has no `avatarUrl`, so the avatar shows its initials fallback. The SSR placeholder is an empty container, so hydration is gated on `[data-island="presence-indicator"][data-island-ready]` + an avatar keyed on `[data-presence-user-id]`.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                              | Status |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-001 | Zero-config presence draws each viewer as an avatar: the initials on the muted fill, ringed by the page background, with an online badge in the primary colour         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-002 | An author `primary` colour recolors the online badge and an author `muted` colour recolors the initials fill                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-003 | Name the indicator's parts as shadcn/ui's Avatar does (the indicator, its avatar group, each avatar, its initials and its badge), with each avatar named by its viewer | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Avatar

The presence indicator is drawn as shadcn/ui's avatar group at base-nova's values, each part named on `data-slot` beside its other names (`-003`):

- `presence-indicator` on the indicator's root, beside `data-testid="presence-indicator"`, `data-presence-count` and its `aria-label`;
- `avatar-group` on the stack of avatars inside it. The avatars overlap by 8 pixels, each set off from the next by a 2-pixel ring in the page background;
- `avatar` on each viewer, beside `data-presence-user-id`, at the small size (`data-size="sm"`, 24 pixels). Each avatar is named by its viewer — the photo's `alt`, or the viewer's name for the initials — and shows that name as its tooltip;
- `avatar-image` on the photo of a viewer who has one;
- `avatar-fallback` on the initials of a viewer who has none, on the muted fill in the muted foreground;
- `avatar-badge` on the dot that says the viewer is here now, in the primary colour, ringed by the page background.

The avatar draws the initials on the muted fill, and the primary colour is the online badge's (`-001`, `-002`). The viewer's name is each avatar's name.

One avatar is drawn per viewer however many tabs she holds, the live join and leave, the per-page scope and the hidden-page rules of the realtime presence stories. shadcn/ui's avatar group can end in a count of the viewers it does not draw (`avatar-group-count`); how many viewers it draws before that count is not decided, so the count is not part of these criteria.

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec (comments)**: `specs/design-system/component-types/specialty/comments.spec.ts`
- **E2E Spec (comment-count)**: `specs/design-system/component-types/specialty/comment-count.spec.ts`
- **E2E Spec (presence-indicator)**: `specs/design-system/component-types/specialty/presence-indicator.spec.ts`
