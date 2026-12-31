# Authored Command Palette

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/navigation/command-palette.ts` (`commandPaletteFields`, `CommandPaletteSearchSchema`)
> **E2E Specs**: `specs/pages/navigation/command-palette-config.spec.ts`
> **API Routes**: `GET /api/command-search`

---

## Overview

The ⌘K command palette is **synthesized** by default: every page gets one, and `palette: { enabled: false }` switches it off app-wide. An app may also place it itself and say _"the palette on this page searches MY endpoint"_.

`command` (the name shadcn/ui gives it) is a component type an author may place, with an optional `search` mode pointing it at a read endpoint and naming its result groups.

### Component Types Covered

| Component       | Schema Type | Purpose                                     |
| --------------- | ----------- | ------------------------------------------- |
| Command palette | `command`   | The global ⌘K overlay, placed by the author |

---

## US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG: Authored Command Palette

**As a** developer,
**I want to** place the ⌘K palette myself and point it at my own search endpoint,
**so that** an app with its own search does not have to switch the platform palette off and rebuild it.

### Configuration

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: command
        search:
          endpoint: /api/search
          placeholder: $t:palette.placeholder
          kindLabels:
            table: Tables
            form: Forms
```

Omitting `search` keeps the built-in quick actions ("Go to <page>", "Create a record in <table>", "Toggle dark mode"). Declaring it **replaces** them: two runtimes bound to one keystroke would open two overlays, so `search` is a mode rather than an addition.

`endpoint` must be a path on this instance — a cross-origin value is refused at decode time, so `sovrium validate` catches it offline rather than the palette querying another origin at runtime.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                    | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMAND-PALETTE-CONFIG-001 | A page authoring a palette carries exactly one, not two                                                                                                                                                                                      | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-002 | Search mode carries the declared endpoint and drops the built-in quick actions                                                                                                                                                               | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-003 | A page authoring no palette still gets the platform one                                                                                                                                                                                      | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-004 | The ⌘K open-capture is emitted in both modes, and the built-in palette mounts only when ⌘K is pressed                                                                                                                                        | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-005 | The mobile sidebar drawer works on a page with no palette                                                                                                                                                                                    | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-006 | A cross-origin search endpoint is refused at boot                                                                                                                                                                                            | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-012 | `type: command-palette` is refused at boot, naming `type: command`                                                                                                                                                                           | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-007 | Authored `groups` render as named groups holding their items in the declared order                                                                                                                                                           | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-008 | Pressing Enter on an item with an `href` navigates to it                                                                                                                                                                                     | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-009 | Choosing an item with an `action` runs the action and closes the palette                                                                                                                                                                     | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-010 | An item's `shortcut` is drawn as keycaps beside its label                                                                                                                                                                                    | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-011 | Typing narrows the items across groups and hides a group left with no match                                                                                                                                                                  | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-013 | The search field is one field: the focused input draws no border, ring or outline of its own, and at most one frame surrounds it                                                                                                             | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-014 | Exactly one item is highlighted at a time; pointing at an item moves that highlight, and an item left under the pointer after the arrows move on paints none                                                                                 | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-015 | A footer below the list shows the keys that drive it (↑ ↓ navigate, ↵ open, Esc close) as keycaps, in the page language                                                                                                                      | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-016 | Search results sharing an id, or sharing a link, are all listed, each leading to its own address, with no duplicate-key warning                                                                                                              | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-017 | With `search`, the authored groups are drawn above the result groups and narrowed by typing                                                                                                                                                  | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-018 | A group whose `visibility` does not hold is absent from the page, not hidden in it                                                                                                                                                           | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-019 | An item whose `visibility` does not hold is absent, and its group keeps the others                                                                                                                                                           | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-020 | An item label carrying `$query` reads the words typed so far, and reads its `emptyLabel` while nothing is typed                                                                                                                              | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-021 | An item `href` carrying `$query` goes to the address with the typed words, URL-encoded                                                                                                                                                       | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-022 | In search mode the result list carries `data-search-state`: `idle` with nothing typed, `searching` with `aria-busy="true"` while an answer is in flight, then `settled` and no longer busy once the results or the no-results line are shown | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-023 | Typing a group's name keeps every item of that group under its name, as typing an item's label keeps that item, and hides the groups it does not name                                                                                        | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-024 | Typing part of a record lists the matches of every table the reader may read in one Records group, each naming its table                                                                                                                     | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-025 | A row or a value the reader may not read through the records API is never a result                                                                                                                                                           | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-026 | Typing a word sends one search for the settled words, not one per keystroke                                                                                                                                                                  | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-027 | The palette offers "Create new record in" only on the tables the reader may create in                                                                                                                                                        | ✅     |
| APP-PAGES-COMMAND-PALETTE-CONFIG-028 | A command item `description` is drawn under its label and found by typing                                                                                                                                                                    | ✅     |

### Records across every readable table (`-024` … `-027`)

The built-in palette finds a reader's pages; it also finds her records, in one "Records" group listing the matches of every table she may read, each naming the table it comes from in her words, never by its machine name. A row or a column she may not read through the records API is never searched and never shown. Typing sends one search for the settled words rather than one per keystroke. And "Create new record in" is offered only on the tables she may create in: a quick action that opens a form she cannot submit is a dead end.

### Authored groups

Reference: shadcn/ui Command

`groups` are the lists of a shadcn Command — a heading, then items with an icon, a label, an optional shortcut, and either an `href` or an `action`. An item's `action` is a `toast` or a `navigate` action, the two a command can run without a form or a record behind it. `groups` belongs to the authored palette. With `search` (a read endpoint) the palette draws them above what the endpoint returns (see "Authored rows beside search" below). They hold navigation, actions and data, never an action that changes the app's config, which no page action can do.

The regression steps of criteria 007–011 are a story block of the file's main regression (`APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION-2`). The specs read roles (`dialog`, `group`, `option`, and the `combobox` field), keycaps and the address the page ends on, never the overlay's markup; the overlay draws through cmdk, whose groups take the group role named after their heading and are hidden when filtering leaves them empty.

Declared once as a reusable component, then placed on any page by its name:

```yaml
components:
  - name: workspace-command
    type: command
    props:
      id: workspace-command
    groups:
      - label: Navigate
        items:
          - { label: Invoices, icon: receipt, href: /invoices, shortcut: [G, I] }
          - { label: Customers, icon: users, href: /customers, shortcut: [G, C] }
      - label: Actions
        items:
          - label: Copy the workspace link
            icon: link
            action:
              type: toast
              message: Workspace link copied
```

### One field, one highlight, keyboard hints (`-013` … `-016`)

Reference: shadcn/ui Command

shadcn/ui's `CommandInput` is one field: a search glyph and a borderless input inside one frame. Its `CommandItem` has one highlighted state, the one cmdk marks `data-selected` — the arrows move it, and so does the pointer. Its dialog tells a first-time reader which keys drive it. The palette does the same.

- `-013` reads the frames from the input up to the command root while the input has focus: the input draws none of its own, and at most one element around it draws one.
- `-014` moves the highlight with the pointer, then with the arrows while the pointer stays put, and requires one selected item throughout and no paint on the item left under the pointer.
- `-015` asks for a footer of keycaps — ↑ ↓ navigate, ↵ open, Esc close — below the list, never among the options. The words are engine strings (`commandPalette.hintNavigate`, `.hintOpen`, `.hintClose`) in English and French, renamed under the `sovrium.` prefix like any other.
- `-016` covers two shapes a search endpoint can answer without doing anything wrong: two hits of one kind that share an id (row 7 of two different tables), and two hits that share a link (two people whose rows both lead to the one `/users` list page). A row key built from either alone would collide. Every hit is listed, and React logs no duplicate-key warning.

### Authored rows beside search, gated, reading the typed words (`-017` … `-021`)

Reference: shadcn/ui Command; Linear, Raycast and GitHub's command palettes, which all keep a few authored rows ("Ask…", "Search docs for…") above the search results and echo the typed words in them.

A searching palette can carry rows of its own — a shortcut, or "ask the assistant about what I just typed":

- **`groups` is honoured beside `search`** (`-017`). The authored groups are drawn above the endpoint's result groups, in their declared order, and typing narrows their items exactly as it does without `search`. An app that wants only the results drops `groups`.
- **A group and an item take `visibility`** (`-018`, `-019`) — the same struct a component takes: `when`, `roles`, `capability`, `runtime`, and the rest. It is resolved on the server, before the palette's configuration is written into the page, so a row whose conditions do not hold is absent from the page rather than hidden in it. A group gated on `runtime: ai` exists only where a model can answer; an item gated on `when: authenticated` is never sent to an anonymous visitor.
- **An item's `label` and `href` may carry `$query`** (`-020`, `-021`), replaced in the browser by the words typed so far — URL-encoded in `href`, so an ampersand does not split the address. Bare `$query` is the palette's own term and is not the page's `$query.<name>` URL property. An item reading the typed words always matches them, so typing never narrows it away. With nothing typed, the item shows its `emptyLabel`; an item that declares none is not drawn until the reader types, since a sentence about words that are not there reads broken.

```yaml
- type: command
  search:
    endpoint: /api/search
    kindLabels: { record: Records }
  groups:
    - label: Shortcuts
      items:
        - { label: Invoices, icon: receipt, href: /invoices }
        - { label: Payroll, icon: wallet, href: /payroll, visibility: { when: authenticated } }
    - label: Ask the assistant
      visibility: { runtime: ai }
      items:
        - label: Ask "$query" about this catalogue
          emptyLabel: Ask about this catalogue
          icon: sparkles
          href: /assistant?q=$query
```

The specs read options, group names and the address the page ends on; `-018` and `-019` also read the palette's configuration block, because a row merely hidden in the browser would still tell an anonymous visitor it exists.

### Implementation Notes

- `-006` is a decode rule; it ships with the schema.
- **`-005`: the phone drawer belongs to the sidebar, not to the palette.** The capture of ⌘K is emitted with the palette and the drawer toggle with the sidebar, so a page carrying a sidebar and no palette keeps its navigation on a phone.
- **The auto-append skips a page that authors one** (`-001`): `applyPageComponentFilters` appends the platform palette unless `palette.enabled === false` or the page tree already carries a `command`.
- **It is absent from `ENGINE_COMPONENT_TYPES`.** The palette emits only a JSON config block and an island host server-side (in the built-in mode a deferred one); the overlay is mounted in the browser, on the first ⌘K at the latest. There is no engine-owned element to carry a class, so a `design.components` entry could only ever be a no-op.
- **The design-system catalog refuses it by name.** A specimen frame draws server markup and the palette renders none, so it is listed with a `not-previewable` refusal rather than left as an unexplained gap.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/navigation/command-palette.ts`
- **Union**: `src/domain/models/app/pages/components/component-types/index.ts` → `allComponents`, `ComponentTypeSchema`, `UNSTYLEABLE_COMPONENT_TYPES`
- **Synthesis**: `src/presentation/render/page/page-component-filters.tsx` → `buildCommandPaletteComponent`, `applyPageComponentFilters`
- **Renderer**: `src/presentation/render/registry/command-palette-component.tsx`
- **Head scripts**: `src/presentation/render/page/command-palette-capture.ts`, `src/presentation/render/page/dynamic-page.tsx`
- **E2E Spec**: `specs/pages/navigation/command-palette-config.spec.ts`

---

## Regression Tests

| Spec ID                                         | Workflow                                                                                         | Status |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| `APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION`   | An app places, points and suppresses its own palette                                             | `[ ]`  |
| `APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION-2` | An operator jumps to invoices and copies the workspace link from authored command groups         | `[ ]`  |
| `APP-PAGES-COMMAND-PALETTE-CONFIG-REGRESSION-3` | A visitor finds a record, keeps the shortcuts, and asks the assistant about the words they typed | `[ ]`  |

---

## Coverage Summary

| User Story                                 | Title                    | Spec Count            | Status   |
| ------------------------------------------ | ------------------------ | --------------------- | -------- |
| US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG | Authored Command Palette | 28                    | Complete |
| **Total**                                  |                          | **28 + 3 regression** |          |
