# Command Palette Opt-Out

> **Feature Area**: Pages - Command Palette (`palette` AppSchema block)
> **Schema**: `src/domain/models/app/palette/index.ts`
> **E2E Specs**: `specs/pages/command-palette.spec.ts`

---

## Overview

Sovrium synthesizes a global command palette (the `⌘K` / `Ctrl+K` search overlay) and appends it to
every rendered page by default. Most apps want this. But an app that ships its **own** search
overlay bound to `⌘K` — for example a documentation site whose navbar has its own search modal —
ends up with **two** overlays opening on the same keystroke.

The optional `palette` block lets an app opt out. Setting `palette: { enabled: false }`
suppresses the platform-synthesized palette entirely: the component is not appended to pages and
the global `⌘K` keybinding is not registered, freeing the shortcut for the app's own overlay. Omitting
the block (or setting `enabled: true`) keeps the default behavior — the palette is present on every
page. This mirrors the `llms.enabled` precedent (an optional, default-on platform feature an app can
turn off from config).

---

## US-PAGES-COMMAND-PALETTE: Opt out of the platform command palette

**As a** developer whose app ships its own `⌘K` search overlay,
**I want to** disable the platform-synthesized command palette via `palette: { enabled: false }`,
**so that** only my overlay responds to `⌘K` and the two do not both open on the same keystroke.

### Configuration

```yaml
name: my-app
palette:
  enabled: false
pages:
  - id: home
    name: home
    path: /
    components:
      - type: text
        element: h1
        content: Home
```

### Behavior

- With `palette: { enabled: false }`, no `command-palette` component is appended to any page and
  the platform `⌘K` keybinding is not registered.
- With the block omitted (or `enabled: true`), the platform command palette is appended to every page
  and `⌘K` opens it (the default).
- The opt-out is a pure render-time gate in `applyPageComponentFilters` — it changes only whether the
  synthesized component is present, never the page's authored components.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                               | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMAND-PALETTE-001                 | An app with `palette.enabled: false` renders no platform palette on a page                                                                              | ✅     |
| APP-PAGES-COMMAND-PALETTE-002                 | An app with the block omitted (default) renders the platform palette on a page                                                                          | ✅     |
| APP-PAGES-COMMAND-PALETTE-003                 | An anonymous visitor's palette and page offer no title or path of a page behind `access`                                                                | ✅     |
| APP-PAGES-COMMAND-PALETTE-004                 | A signed-in reader is offered the gated pages their session may open, and no others                                                                     | ✅     |
| APP-PAGES-COMMAND-PALETTE-005                 | A public page is offered to every caller, signed in or not                                                                                              | ✅     |
| APP-PAGES-COMMAND-PALETTE-REGRESSION          | The palette is gated by `palette.enabled`                                                                                                               | ✅     |
| APP-PAGES-COMMAND-PALETTE-ACCESS-REGRESSION   | The palette offers each caller only the pages they may open                                                                                             | [ ]    |
| APP-PAGES-COMMAND-PALETTE-006                 | The palette lists only the fields its reader may read; an admin finds every one                                                                         | ✅     |
| APP-PAGES-COMMAND-PALETTE-ACCESS-REGRESSION-2 | A member opens the claims desk and her palette names no field kept from her                                                                             | [ ]    |
| APP-PAGES-COMMAND-PALETTE-007                 | The palette lists only the tables its reader may read, never the name or the fields of a table kept from them; an admin finds every one                 | ✅     |
| APP-PAGES-COMMAND-PALETTE-008                 | A page behind a shared password is named in no page list, by path or by title, before or after its password is typed, while the public pages are listed | ✅     |
| APP-PAGES-COMMAND-PALETTE-009                 | A page whose address is a pattern, a wildcard or a parameter, is named in no page list, since no single page opens at it                                | ✅     |
| APP-PAGES-COMMAND-PALETTE-ACCESS-REGRESSION-3 | A member opens the back office and his palette names no table kept from him                                                                             | [ ]    |

### The palette offers only the pages the caller may open (`APP-PAGES-COMMAND-PALETTE-003` … `-005`)

The platform palette carries a "Go to" action for every static page, and its
list is written into every page the app renders. A page a visitor cannot open
must not be offered: its title and path tell an anonymous visitor that it
exists and where.

The palette is the one enumeration of pages that is rendered per request, so
unlike the sitemap, `/llms.txt` or `/feed.xml` it can answer each caller on its
own terms: a page is offered when the caller may open it, by the same rule the
page itself applies. An anonymous visitor is offered only pages with no
`access` or an `access` open to everyone (`-003`); a signed-in reader is also
offered the pages requiring a session and those whose roles include theirs, and
no other (`-004`). Public pages are offered to everyone (`-005`).

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: editor
pages:
  - name: home
    path: / # offered to everyone
  - name: members
    path: /members
    access: authenticated # offered once signed in
  - name: editorial
    path: /editorial
    access: [admin, editor] # offered to admins and editors only
```

### Implementation References

- **Schema**: `src/domain/models/app/palette/index.ts` (`palette.enabled`)
- **Gate**: `src/presentation/render/page/page-component-filters.tsx` (`applyPageComponentFilters`)
- **Page list (access filtering, `-003` … `-005`)**: `buildCommandPaletteComponent` in `src/presentation/render/page/page-component-filters.tsx` builds `props.pages` from every static page; it receives the request's `session` and keeps only the pages that caller may open
- **E2E Spec**: `specs/pages/command-palette.spec.ts`
