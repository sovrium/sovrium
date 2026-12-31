# Sidebar Entry Disclosure

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` (`SidebarNavItemSchema.children`, `SidebarNavItemSchema.source`, `SidebarNavItemSchema.defaultExpanded`, `SidebarItemSourceSchema`, `SidebarSubItemSchema`)
> **E2E Specs**: `specs/pages/navigation/sidebar-disclosure.spec.ts`

---

## Overview

A destination whose contents are themselves navigable — a Records page over many tables, a Files page over many buckets, a console section over its own pages — costs a reader a click and a full page load just to find out what is under it, and another to go back out if it was the wrong one. Every operator console converges on the same answer: the entry expands in place.

An entry becomes a disclosure by declaring what it expands into. `children` is a KNOWN set, rendered with no fetch at all — so it has no spinner, no empty placeholder and no dependency on an endpoint that need not exist. `source` is DATA the config cannot enumerate, fetched on FIRST expand so that a sidebar of ten disclosures costs ten requests only to a reader who opens all ten, and carrying the three states a fetch can be in.

Declaring both is refused. The two lists behave differently on purpose, and there is no defensible way to give one list a loading state for half its rows. The authored-plus-fetched pairing belongs to a GROUP, which already supports it.

### Component Types Covered

| Component | Schema Type | Purpose                                                    |
| --------- | ----------- | ---------------------------------------------------------- |
| Sidebar   | `sidebar`   | Navigation container whose entries expand into sub-entries |

---

## US-PAGES-NAVIGATION-SIDEBAR-DISCLOSURE: Sidebar Entry Disclosure

**As a** developer,
**I want to** let a sidebar entry expand into sub-entries I author or an endpoint supplies,
**so that** a reader can see and reach what is inside a destination without leaving the page they are on.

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
          - label: Data
            items:
              - label: Reports
                href: /reports
                children:
                  - label: Monthly
                    href: /reports/monthly
                  - label: Quarterly
                    href: /reports/quarterly
                    childrenProps:
                      data-testid: quarterly-parts
                    children:
                      - label: By region
                        href: /reports/quarterly?split=region
                        showWhen:
                          section: /reports/quarterly
                      - label: By product
                        href: /reports/quarterly?split=product
                        showWhen:
                          section: /reports/quarterly
              - label: Settings
                href: /settings
                defaultExpanded: true
                expandLabel: Ouvrir {label}
                collapseLabel: Fermer {label}
                children:
                  - label: Profile
                    href: /settings/profile
              - label: Products
                href: /products
                source:
                  endpoint: /api/tables/products/records
                  rowsKey: records
                  labelKey: name
                  hrefTemplate: /products/{name}
                  loadingLabel: Loading…
                  errorLabel: Couldn't load the list.
                  emptyLabel: No items.
```

The affordances are what make this navigation rather than decoration: a `button aria-expanded` the keyboard reaches, an `aria-controls` naming the list it governs, and a name that says WHICH entry is being expanded. `expandLabel` and `collapseLabel` must carry `{label}`, because a fixed string gives every disclosure in the sidebar one accessible name — the exact "which one is this?" a name exists to answer.

The entry's own label stays a real link to its own page throughout. Turning the whole row into a toggle would let a reader open the list of a destination's parts but never the destination itself.

A disclosure whose section is the current page is **open on arrival**, resolved server-side alongside the current-entry mark, so an operator deep-linking into an object sees its siblings without a second click. That auto-open is one-directional: it never closes a disclosure the reader opened, and never re-opens one they shut — see `US-PAGES-NAVIGATION-SIDEBAR-CLIENT-CURRENT` for the client half.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                     | Status |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SIDEBAR-DISCLOSURE-001 | An entry with children renders a named toggle governing a shut list                                                                                                                                                           | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-002 | Opening the toggle reveals the children and renames the control                                                                                                                                                               | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-003 | The entry label stays a link to its own page while the toggle expands it; the toggle sits over the end of the link's row, so pointing at either lights the whole row, and the two stay separate controls, each reached by Tab | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-004 | defaultExpanded starts the disclosure open, with the declared toggle names                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-005 | A fetched list is requested on FIRST expand, and only once                                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-006 | A fetched list says which of its three states it is in                                                                                                                                                                        | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-007 | The disclosure of the current section is open on arrival, with its current child marked                                                                                                                                       | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-008 | An entry declaring both children and source is refused at boot                                                                                                                                                                | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-009 | A toggle name carrying no {label} placeholder is refused at boot                                                                                                                                                              | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-010 | A sub-entry renders its own children as an always-open list, with no second toggle                                                                                                                                            | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-011 | showWhen removes an entry outside its section and renders it inside, at any level                                                                                                                                             | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-012 | A sub-entry naming a list it does not have is refused at boot                                                                                                                                                                 | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-013 | An entry whose href declares a query is current only when the request carries it                                                                                                                                              | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-014 | A badge on an entry inside a disclosure survives hydration, at every depth                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-015 | A disclosure entry's own source query reaches the fetch, as a group's does                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-016 | `source.loading: skeleton` draws placeholder rows while a fetched list loads, where the default, `label`, shows its loading label                                                                                             | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-017 | Names its parts as shadcn/ui does: the toggle beside an entry, the nested list, each nested item and each nested link name their part, in the served page and once the disclosure has mounted                                 | ✅     |
| APP-PAGES-SIDEBAR-DISCLOSURE-018 | Each entry a group fetches opens onto its own fetched children: `source.childrenSource` is requested on first expand, its `query` filled from the parent row                                                                  | ✅     |

### Implementation Notes

- **The nesting stops at THREE levels, structurally.** The third level is the contents of one page (a page holding dozens of component types under a few headed categories wants those categories where the navigation is), so it belongs in the chrome of that page only — which is what `showWhen` says. `SidebarLeafItemSchema` is the plain entry with no `children`, so a FOURTH level is a type error rather than a convention, and declaring each level as its own type keeps the schema free of `Schema.suspend`, which a self-referential entry would need and which publishes a recursive definition no config author can read.
- **The third level is always open and carries no toggle.** A sub-entry with `children` takes `childrenProps` — so the list can be named — and none of the disclosure fields (`defaultExpanded`, `expandLabel`, `collapseLabel`, `source`). A toggle inside a toggle needs an accessible name saying which of two nestings it operates, and there is no brief wording that does; and a level scoped to its own section is already gated by where the reader is, so a second gesture to reveal it carries no decision. A FETCHED third level is likewise not expressible: a list with a loading, an error and an empty state needs a disclosure to host them.
- **An `href` that declares a query is current only when the request carries it (`-013`).** A set of rows differing only by `?category=` would otherwise all match at once, and `aria-current` is the single element that answers "where am I" for a screen-reader user. An entry whose `href` declares no query matches by path alone.
- **The page cache key carries the query state.** Because the mark depends on the raw query, `/kit` and `/kit?category=interactive` are two cache entries even when `interactive` is the default category. `buildPageCacheKey` holds a three-state term per declared property (`absent` / `exact` / `unknown`), so the number of entries is bounded by the schema rather than by visitor input.
- **`showWhen` is the one gate that reads the request path**, and it is a sidebar field rather than a member of `visibility` for two reasons: every `visibility` predicate reads a world that is not the URL path (session, host config, bound row, query string), and `visibility` walks a component's `children`, which `groups[].items[]` is not. Its predicate is exactly `activeMatch: prefix`, so there is one prefix rule in the module. A gated entry is REMOVED from the document rather than hidden, the way `visibility.query` is: a navigation that ships every row and hides most of them is one whose landmark, tab order and screen-reader reading all disagree with the screen.
- **First-expand-only is observable, and the spec observes it** by counting requests rather than by asserting on a spinner. A collapse leaves the loaded list cached, so re-opening paints from it without a second request.
- **The three phase labels live on the ITEM source, not on the group source.** A group's fetched entries render nothing until they arrive, which is right for a list nobody asked for. A disclosure is the opposite: the reader has just clicked it open, and silence reads as a broken control.
- **The phase labels default to** `Loading…`, `Couldn't load the list.` and `No items.`. Each accepts a `$t:` key, so an app shipping in another language is not stuck with them.
- **`-007` is resolved server-side**, alongside `aria-current`, for the same reason: a navigation that only knows where it is after hydration has told a screen-reader user nothing. The client half — re-opening after a same-document navigation, and respecting a manual collapse — is `APP-PAGES-SIDEBAR-CURRENT-005`.
- **`-008` and `-009` are decode rules.**

### On the shadcn/ui anatomy

Reference: shadcn/ui Sidebar

A disclosure is drawn with the nested parts of shadcn/ui's Sidebar, each named on `data-slot` (`-017`):

- `sidebar-menu-action` on the chevron toggle that sits beside an entry's link;
- `sidebar-menu-sub` on the nested list, drawn with a rule down its left side in the sidebar's border colour (`--sidebar-border`);
- `sidebar-menu-sub-item` on each nested item, and `sidebar-menu-sub-button` on each nested link.

The names are the same in the page the server sends and after the disclosure has mounted, so a reader without JavaScript and a reader with it meet one anatomy, and the island does not redraw the list into another. The toggle keeps its name, its `aria-expanded` and its `aria-controls`; the entry label stays a link; the third level stays an always-open list with no second toggle.

### A skeleton while a fetched list loads (APP-PAGES-SIDEBAR-DISCLOSURE-016)

Reference: shadcn/ui Sidebar

A fetched disclosure says it is loading with its `loadingLabel` (`-006`). shadcn/ui's Sidebar draws placeholder rows instead (SidebarMenuSkeleton), which keep the list's height and do not jump when the rows arrive. `loading: label | skeleton` on a fetched entry's `source` chooses between them (default `label`).

The regression steps of `-016` are the last story block of `APP-PAGES-SIDEBAR-DISCLOSURE-REGRESSION` (`APP-PAGES-SIDEBAR-DISCLOSURE-SKELETON-REGRESSION`). The skeleton is read from shadcn's `data-sidebar="menu-skeleton"`.

A fragment of a page's `components`:

```yaml
- type: sidebar
  groups:
    - label: Data
      items:
        - label: Products
          href: /products
          source:
            endpoint: /api/tables/products/records
            rowsKey: records
            labelKey: name
            hrefTemplate: /products/{name}
            loading: skeleton
```

### Both levels from data (APP-PAGES-SIDEBAR-DISCLOSURE-018)

A group's `source` yields flat entries, and an authored entry's `source` fetches the children of one entry someone wrote down. `source.childrenSource` on a group is the second level from data: every client, each opening onto its own projects, when neither the clients nor the projects are known as the config is written. Each fetched entry becomes a disclosure (its label still a link, a named toggle beside it), and its list is fetched on first expand from `childrenSource`, whose `query` values take the `{field}` grammar `hrefTemplate` already speaks, filled from the PARENT row. `labelKey`, `hrefTemplate` and `itemProps` read the child row, as they do everywhere. The children take no `childrenSource` of their own: a fetched third level is a tree browser, and the `tree` component is its home.

```yaml
pages:
  - name: home
    path: /
    components:
      - type: sidebar
        groups:
          - label: Clients
            source:
              endpoint: /api/tables/companies/records
              rowsKey: records
              labelKey: name
              hrefTemplate: /clients/{name}
              childrenSource:
                endpoint: /api/tables/projects/records
                rowsKey: records
                query: { filter: 'company:{name}' }
                labelKey: name
                hrefTemplate: /projects/{name}
```

A `groupBy` on one flat source, rendering one disclosure per distinct value, is not offered: it would fetch every child up front, and it cannot link the parent to a page of its own.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` → `SidebarNavItemSchema.children`, `SidebarNavItemSchema.source`, `SidebarItemSourceSchema`, `SidebarSubItemSchema.children`, `SidebarLeafItemSchema`, `SidebarShowWhenSchema`
- **Validation**: `src/domain/models/app/pages/sidebar-nav-validation.ts`
- **Renderer**: `src/presentation/render/registry/sidebar-groups.tsx`
- **Current-entry pass**: `src/presentation/render/resolve/sidebar-current-resolver.ts`

---

## Regression Tests

| Spec ID                                            | Workflow                                                                         | Status |
| -------------------------------------------------- | -------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SIDEBAR-DISCLOSURE-REGRESSION`          | A reader opens, reads and reaches a nested destination without leaving the page  | `[ ]`  |
| `APP-PAGES-SIDEBAR-DISCLOSURE-SKELETON-REGRESSION` | An operator opens a slow product list and sees placeholder rows until it arrives | `[ ]`  |

---

## Coverage Summary

| User Story                             | Title                    | Spec Count            | Status   |
| -------------------------------------- | ------------------------ | --------------------- | -------- |
| US-PAGES-NAVIGATION-SIDEBAR-DISCLOSURE | Sidebar Entry Disclosure | 18                    | Complete |
| **Total**                              |                          | **18 + 2 regression** |          |
