# Sidebar Entry Props

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` (`SidebarNavItemSchema.props`, `SidebarNavItemSchema.childrenProps`, `SidebarGroupSourceSchema.itemProps`, `SidebarSubItemSchema`), `src/domain/models/app/pages/components/component-types/layout/sidebar-source.ts` (`icon`, `badge`)
> **E2E Specs**: `specs/pages/navigation/sidebar-entry-props.spec.ts`

---

## Overview

A sidebar entry carrying nothing but a label can only be reached BY that label. Every assertion, every analytics hook and every operator runbook that names a row therefore depends on display copy — and a reword, a translation or a `$t:` key change moves all of them at once, silently, with nothing failing until someone reads the results.

A FETCHED entry is worse: its label is whatever the endpoint returned. The row listing a table cannot be pointed at at all until someone already knows which tables exist, which is exactly the knowledge a data-driven sidebar exists because the config does not have.

`props` gives an entry a name that does not move. `itemProps` gives every fetched entry one, with `{field}` placeholders filled from the row — the same grammar `hrefTemplate` uses two fields above it, so a row is never addressed two ways in one config. `childrenProps` names a disclosure's list, which a child's own props cannot: one row is not the set.

The other half of the contract is what a props bag may **not** set. `href`, the classes, `aria-current`, `aria-expanded` and `aria-controls` are computed by the renderer from the entry's own fields and state. A second owner does not conflict loudly; it loses, and the attribute an author wrote simply is not there.

### Component Types Covered

| Component | Schema Type | Purpose                                                    |
| --------- | ----------- | ---------------------------------------------------------- |
| Sidebar   | `sidebar`   | Navigation container whose rows carry their own attributes |

---

## US-PAGES-NAVIGATION-SIDEBAR-ENTRY-PROPS: Sidebar Entry Props

**As a** developer,
**I want to** put my own attributes on a sidebar entry, on each entry a source fetches, and on a disclosure's list,
**so that** every row of the navigation is addressable by a name that survives a rewrite of its label.

### Configuration

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: sidebar
        props:
          id: app-sidebar
        groups:
          - label: Products
            items:
              - label: All products
                href: /products
                props:
                  data-testid: nav-products
              - label: Reports
                href: /reports
                props:
                  data-testid: nav-reports
                childrenProps:
                  data-testid: nav-reports-children
                children:
                  - label: Monthly
                    href: /reports/monthly
                    props:
                      data-testid: nav-reports-monthly
            source:
              endpoint: /api/tables/products/records
              rowsKey: records
              labelKey: name
              hrefTemplate: /products/{name}
              itemProps:
                data-testid: nav-product-{name}
```

The key vocabulary is the one every other component's `props` already speaks — camelCase, `data-*`, `aria-*` — because one prop grammar is easier to teach than two, and because it publishes one JSON Schema definition rather than a second, narrower one.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                           | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-001 | An authored entry carries its declared attributes on its own link                                                   | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-002 | A fetched entry fills its {field} placeholders from its own row                                                     | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-003 | A disclosure names its list and each of its children                                                                | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-004 | A props key the renderer owns is refused at boot, naming the key and the entry                                      | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-005 | A renderer-owned key in an itemProps template is refused at boot                                                    | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-006 | `menuAction` draws a named icon control on the entry row that goes where the action says, not where the entry links | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-007 | Each fetched entry draws the icon its row names, an emoji or a Lucide icon, and a row naming neither draws no icon  | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-008 | Each fetched entry draws the badge its row fills, and a row whose value is 0 draws none                             | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-009 | A badge bound to the reader's unread count drops for the member who read the space, and only for her                | ✅     |
| APP-PAGES-SIDEBAR-ENTRY-PROPS-010 | An icon written out that is neither a Lucide name nor one emoji is refused at boot, naming the value                | ✅     |

### Implementation Notes

- **The attribute belongs on the LINK, not on a wrapper.** A testid on a surrounding `li` leaves the thing being clicked, focused and read out still unnamed — which is most of what a nav row is for.
- **`{field}`, not a new token.** `hrefTemplate` already addresses the row with `{name}`; giving `itemProps` a second spelling would make the sidebar the one place in the config where one value is written two ways. This is a deliberate divergence from the `$item.*` / `$record.*` grammar used by record-bound components: the sidebar's fetched entries are projected by `labelKey` + `hrefTemplate`, not bound as records, and the projection already has a placeholder syntax.
- **A refused key is refused BY NAME.** `Schema.Record` drops a key that does not match its pattern with no error at all, so a props bag is the worst place to leave a conflict implicit. The rule names the entry, the field and the key.
- **The refused set is exactly what the renderer computes**: `href`, `class`, `className`, `aria-current`, `aria-expanded`, `aria-controls`. Classes are on the list because an entry's classes depend on whether it is the current page, and that state is resolved server-side — a config-supplied `className` would have to be merged against a value it cannot see.
- **`-004` and `-005` are decode rules.**

### An action beside an entry (APP-PAGES-SIDEBAR-ENTRY-PROPS-006)

Reference: shadcn/ui Sidebar

shadcn/ui's SidebarMenuAction puts a second control on an entry's row — a settings cog, a "more" button — that does something other than follow the entry. `menuAction` on a nav entry has the same shape as a group's `action`: `{ icon, label, href }`, a link only. Its `label` is its accessible name, since it draws only its icon.

The regression steps of `-006` are a story block of `APP-PAGES-SIDEBAR-ENTRY-PROPS-REGRESSION` (`APP-PAGES-SIDEBAR-ENTRY-PROPS-ACTION-REGRESSION`).

Declared once as a reusable component, then placed on any page by its name:

```yaml
components:
  - name: project-nav
    type: sidebar
    groups:
      - label: Projects
        items:
          - label: Harbour renovation
            href: /projects/harbour
            menuAction:
              icon: settings
              label: Harbour renovation settings
              href: /projects/harbour/settings
```

### An icon and a badge on each fetched entry (APP-PAGES-SIDEBAR-ENTRY-PROPS-007 to -010)

A sidebar fed from records — a community's spaces, a team's channels — needs each entry's own icon and its own count. `itemProps` cannot carry them: it writes HTML attributes, and an icon or a count is drawn content. So a fetched source takes `icon` and `badge`, the key names an authored entry already has, filled from the row with `hrefTemplate`'s `{field}` grammar:

```yaml
groups:
  - label: Spaces
    source:
      endpoint: /api/tables/spaces/records
      rowsKey: records
      labelKey: name
      hrefTemplate: /spaces/{id}
      icon: '{emoji}' # a Lucide name or one emoji
      badge: '{unreadCount}' # the reader's own unread count, or any field
```

- **An icon is a Lucide name or one emoji.** Written out, anything else is refused when the config is read (`-010`). Filled from a row, a value that is neither draws no icon for that row (`-007`): no check can see row data, and one bad row must not take the sidebar down.
- **A badge of empty or `0` draws nothing** (`-008`), so an entry with nothing new stays quiet.
- **`{unreadCount}` is the reader's own count.** A `readState` relationship gives each row of the parent table a per-reader `unreadCount`, counted only over the children she may read; reading the space drops her badge and no one else's (`-009`).
- An authored entry's count keeps its own `badge: { endpoint, valuePath }` source.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` → `SidebarNavItemSchema.props`, `SidebarNavItemSchema.childrenProps`, `SidebarGroupSourceSchema.itemProps`
- **Schema**: `src/domain/models/app/pages/components/props.ts` → the shared `ComponentPropsSchema` key vocabulary
- **Validation**: `src/domain/models/app/pages/sidebar-nav-validation.ts`
- **Renderer**: `src/presentation/render/registry/sidebar-groups.tsx`
- **Island**: `src/presentation/islands/navigation/sidebar-groups-island.tsx`

---

## Regression Tests

| Spec ID                                           | Workflow                                                                 | Status |
| ------------------------------------------------- | ------------------------------------------------------------------------ | ------ |
| `APP-PAGES-SIDEBAR-ENTRY-PROPS-REGRESSION`        | Every sidebar row is addressable by a name display copy cannot move      | `[ ]`  |
| `APP-PAGES-SIDEBAR-ENTRY-PROPS-ACTION-REGRESSION` | A project lead opens a project settings from the action beside its entry | `[ ]`  |

---

## Coverage Summary

| User Story                              | Title               | Spec Count            | Status   |
| --------------------------------------- | ------------------- | --------------------- | -------- |
| US-PAGES-NAVIGATION-SIDEBAR-ENTRY-PROPS | Sidebar Entry Props | 10                    | Complete |
| **Total**                               |                     | **10 + 2 regression** |          |
