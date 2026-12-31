# Sidebar Navigation Groups

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` (`sidebarFields.groups`, `SidebarGroupSchema`, `SidebarGroupSourceSchema`, `SidebarNavItemSchema`)
> **E2E Specs**: `specs/pages/navigation/`

---

## Overview

The `sidebar` component is a layout box: it renders a `div` and whatever children the author puts in it. An app that wants navigation there would have to assemble its own tree of containers, headings and anchors, each app a slightly different one, with slightly different accessibility.

`groups` makes the shape declarative: blocks — labelled, or deliberately not — whose entries are either **authored** (`items`, fixed at config time) or **fetched** (`source`, one entry per row of a system read endpoint). A group may carry both — authored first — which is what lets "All products" sit above a live list of every product without inventing a second group.

Because the shape is declared rather than assembled, the rendering can be accessible by construction: one navigation landmark, real links, group headings.

### Component Types Covered

| Component | Schema Type | Purpose                             |
| --------- | ----------- | ----------------------------------- |
| Sidebar   | `sidebar`   | Layout box and navigation container |

---

## US-PAGES-NAVIGATION-SIDEBAR-GROUPS: Sidebar Navigation Groups

**As a** developer,
**I want to** declare labelled navigation groups on a sidebar, with entries I author and entries fetched from an endpoint,
**so that** application chrome is configuration rather than hand-assembled markup, and reflects what exists at request time.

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
          - label: Overview
            items:
              - label: Home
                href: /
                icon: home
              - label: Activity
                href: /activity
          - label: Products
            items:
              - label: All products
                href: /products
            source:
              endpoint: /api/tables/products/records
              rowsKey: records
              labelKey: name
              hrefTemplate: /products/{name}
```

An entry may also say where it is and what it counts:

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: sidebar
        groups:
          - label: Data
            items:
              - label: Tables
                href: /tables
                activeMatch: prefix
                badge:
                  endpoint: /api/admin/tables/overview
                  valuePath: totals.tables
              - label: Agents
                href: /agents
                badge: Beta
```

`activeMatch` decides how an entry recognises itself as the current page — `exact` by default, `prefix` for a section entry that should stay marked while the visitor is inside it. It is per ENTRY rather than per sidebar because a root entry (`href: /`) under prefix matching marks every page in the app, which is the first mistake a hand-written sidebar makes.

`badge` takes either literal text (a status word the config can state truthfully) or a read endpoint plus a value path (a count it cannot).

`source` is the shared rows-envelope system source, so a group inherits everything that binding already does — including `param` (a group listing whichever collection the route names) and `query` (a statically filtered group). `labelKey` and `hrefTemplate` are the two projections that turn an arbitrary row into a navigation entry.

A sidebar can also give its column back on a narrow screen:

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: sidebar
        rail: { below: xl }
        groups:
          - label: Data
            items:
              - { label: Tables, href: /tables, icon: table }
              - { label: Files, href: /files, icon: folder }
```

`rail` renders the sidebar as an ICON RAIL at every width below the named breakpoint, and leaves it full at that breakpoint and above. Without it the sidebar is full at every width.

A parent entry can also be a toggle and nothing else, by leaving its destination out:

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: sidebar
        groups:
          - label: Application
            items:
              # no href: the whole row opens and shuts its own list
              - label: Records
                icon: table
                children:
                  - { label: Customers, href: /tables/customers }
                  - { label: Orders, href: /tables/orders }
              # a parent that IS a page keeps its href and stays a link
              - label: Files
                href: /files
                icon: folder
                children:
                  - { label: Uploads, href: /files/uploads }
```

Omitting `href` is only allowed on a TOP-LEVEL entry, and only when it has children (authored or fetched). A sub-entry and a leaf always require one.

A group can also carry no category label at all:

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: sidebar
        groups:
          # no label: one row standing above the first heading
          - items:
              - { label: Welcome, href: /, icon: home, activeMatch: exact }
          - label: System
            items:
              - { label: Decisions, href: /system/decisions, icon: file-text }
```

Omitting `label` makes the group contribute **no heading and no landmark of its own**: its entries render straight into the navigation, above the first labelled group, keeping every treatment the entries below them get.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                  | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SIDEBAR-GROUPS-001     | Authored groups render as a navigation landmark of real links under their headings                                                                                                                                                                         | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-002     | An entry icon renders as an inline SVG before its label                                                                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-003     | A sourced group lists one entry per row, after the authored entries                                                                                                                                                                                        | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-004     | A group with neither items nor source is refused at boot, naming the group                                                                                                                                                                                 | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-005     | Each group is its own named navigation landmark                                                                                                                                                                                                            | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-006     | The entry for the current page is marked, server-side                                                                                                                                                                                                      | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-007     | A prefix entry stays marked when the visitor drills in                                                                                                                                                                                                     | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-008     | An entry badge renders its literal, or a live count from its endpoint                                                                                                                                                                                      | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-009     | A group source query reaches the fetch, so a filtered group renders filtered                                                                                                                                                                               | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-010     | An entry badge is named a `badge` (`data-component-type`), whether its value is written in the config or fetched from its endpoint                                                                                                                         | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-011     | An entry whose `href` is a translation key is marked current on the address it resolves to, in every language, and its link keeps that language's address                                                                                                  | ✅     |
| APP-PAGES-SIDEBAR-RAIL-001       | Below the named breakpoint the sidebar is a fixed-width icon rail, every entry still drawing its icon                                                                                                                                                      | ✅     |
| APP-PAGES-SIDEBAR-RAIL-002       | In the rail the entry labels and group headings stop being painted, and every entry keeps its accessible name and gains a pointer tooltip                                                                                                                  | ✅     |
| APP-PAGES-SIDEBAR-RAIL-003       | At the breakpoint the full sidebar returns, and a sidebar declaring no rail never collapses (the control)                                                                                                                                                  | ✅     |
| APP-PAGES-SIDEBAR-RAIL-004       | The rail keeps its keyboard order and its current-entry mark                                                                                                                                                                                               | ✅     |
| APP-PAGES-SIDEBAR-TOGGLE-001     | An entry with children and no href renders as one toggle button, which opens and shuts its list without leaving the page                                                                                                                                   | ✅     |
| APP-PAGES-SIDEBAR-TOGGLE-002     | A toggle parent never carries the current-page mark, even while the reader is on one of its own children                                                                                                                                                   | ✅     |
| APP-PAGES-SIDEBAR-TOGGLE-003     | A parent that declares an href still navigates, with its chevron beside it (the control)                                                                                                                                                                   | ✅     |
| APP-PAGES-SIDEBAR-TOGGLE-004     | An entry with neither an href nor children is refused at boot, naming the entry                                                                                                                                                                            | ✅     |
| APP-PAGES-SIDEBAR-UNLABELLED-001 | A group with no label renders its entries above the first heading, contributing neither a heading nor a landmark                                                                                                                                           | ✅     |
| APP-PAGES-SIDEBAR-UNLABELLED-002 | An entry in a label-less group takes the shared current-entry treatment, `aria-current` included                                                                                                                                                           | ✅     |
| APP-PAGES-SIDEBAR-UNLABELLED-003 | The same navigation with that group LABELLED gets its heading and its own landmark back (the control)                                                                                                                                                      | ✅     |
| APP-PAGES-SIDEBAR-UNLABELLED-004 | In a rail a label-less group's entries centre their icons and keep their accessible names                                                                                                                                                                  | ✅     |
| APP-PAGES-SIDEBAR-PERSIST-001    | A collapsible sidebar a reader collapsed is served collapsed after a reload, read from a cookie on the server                                                                                                                                              | ✅     |
| APP-PAGES-SIDEBAR-PERSIST-002    | A sidebar written with `persist` is refused at load, naming that the fold is always remembered in the `sidebar_state` cookie                                                                                                                               | ✅     |
| APP-PAGES-SIDEBAR-COLLAPSE-001   | `collapsible: icon` and a `trigger` fold the sidebar to an icon strip whose entries keep their names, and unfold it again                                                                                                                                  | ✅     |
| APP-PAGES-SIDEBAR-COLLAPSE-002   | `collapsible: offcanvas` moves the sidebar off the page and gives its width to the main column; the trigger brings it back                                                                                                                                 | ✅     |
| APP-PAGES-SIDEBAR-COLLAPSE-003   | Control or Command with B toggles a collapsible sidebar, unless `trigger.shortcut` is `false`                                                                                                                                                              | ✅     |
| APP-PAGES-SIDEBAR-COLLAPSE-004   | With `collapsible: none`, the default, no trigger is drawn and the shortcut leaves the sidebar expanded                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-COLLAPSE-005   | `side: right` places the sidebar against the right edge, after the main column                                                                                                                                                                             | ✅     |
| APP-PAGES-SIDEBAR-COLLAPSE-006   | `variant: floating` stands the sidebar off the page edge, and each variant is named on the sidebar                                                                                                                                                         | ✅     |
| APP-PAGES-SIDEBAR-COLLAPSE-007   | `railHandle` draws a rail along the sidebar edge that folds and unfolds it when pressed                                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-012     | A group `action` draws a named icon button in the group heading row that follows its link and is not an entry of the group                                                                                                                                 | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-013     | Names its parts as shadcn/ui does: the sidebar, its content, each group, its heading, each list, each item, each entry and each badge name their part, and the current entry states it is active, on the sidebar's accent colours                          | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-014     | A `collapsible` group is shut on arrival unless it holds the current entry; its label is the control that opens and shuts it, by pointer or keyboard, and stays on the same line as the group opens and shuts                                              | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-015     | A group holding a non-zero `destructive` count opens on arrival, and once shut it repeats that count beside its label without renaming the control                                                                                                         | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-016     | A `destructive` count of zero is not drawn, and does not open its group                                                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-017     | A `collapsible` group with no `label` is refused at boot, naming the key                                                                                                                                                                                   | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-018     | In an app whose primary is not neutral, a resting entry and its icon are written in the sidebar's ink, never in the primary, and only the current entry is filled                                                                                          | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-019     | Badges bound to the same endpoint each show their own `valuePath`, and the endpoint is read once per page load                                                                                                                                             | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-020     | A fetched entry whose filled `hrefTemplate` is the request path is marked current like an authored one, and takes the mark from a shorter authored `prefix` entry                                                                                          | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-021     | A group `source` declaring `activeMatch: prefix` keeps its fetched entry marked while the reader is on a page below it, never on a sibling address                                                                                                         | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-022     | A group `source.query` value naming `$currentUser.id` is resolved on the server per request, so each reader lists only their own rows and the page carries the reader id, never the reference                                                              | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-023     | An entry `source.query` and a `childrenSource.query` naming `$currentUser.id` are resolved the same way                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-024     | An anonymous reader is sent no reference and lists no one's rows, and a reader signing in afterwards is served their own resolution rather than the anonymous page                                                                                         | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-025     | An entry the server marked current and the browser un-marks, because a longer fetched entry is the page, goes back to the resting entry ink, never the app primary and never the accent ground                                                             | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-026     | A group `source` whose endpoint answers a bare JSON array reads that array as its rows, whatever `rowsKey` says, so a group over `GET /api/tables` lists one entry per table its reader may read, linking to `/{name}`, and never a table she may not read | ✅     |
| APP-PAGES-SIDEBAR-GROUPS-027     | Among authored entries matching the address, only the one with the longest href is current, on arrival and after an announced navigation, and a sub-entry takes the mark from its prefix parent, whose list stays open                                     | ✅     |
| APP-PAGES-SIDEBAR-MENU-001       | An entry with a `menu` is a sidebar menu button that opens its pages as a menu, is neither a link nor marked current, and reaches the page picked from the menu                                                                                            | [ ]    |
| APP-PAGES-SIDEBAR-PERSIST-003    | A sidebar declared folded by default is served folded on a first visit, and a reader who unfolds it finds it unfolded after a reload                                                                                                                       | [ ]    |

### Collapsible groups (APP-PAGES-SIDEBAR-GROUPS-014 … -017)

A sidebar that lists every destination of a large app does not fit a laptop screen. `collapsible: true` folds a group behind its own label — shadcn/ui's collapsible sidebar group, a `SidebarGroup` inside a `Collapsible` whose `SidebarGroupLabel` is the trigger:

```yaml
- type: sidebar
  groups:
    - label: Activity
      collapsible: true
      items:
        - label: Runs
          href: /runs
          badge:
            endpoint: /api/admin/automations/runs?status=failed
            valuePath: total
            variant: destructive
    - label: Data
      collapsible: true
      items:
        - { label: Records, href: /records, activeMatch: prefix }
```

Folding is only honest if what is folded away cannot be something the reader needed, so the open state is DERIVED on arrival, never stored: the group holding the current entry is open, a group holding a non-zero `destructive` count is open, and every other group is shut. The reader can open or shut any group; a shut group holding a destructive count repeats it beside its label. A badge's `variant` is shadcn/ui's Badge variant, narrowed to `secondary` (the default, a tally) and `destructive` (a count of failures, drawn only when it is not zero).

### The toggle parent (APP-PAGES-SIDEBAR-TOGGLE-001 … -004)

Where a parent is not itself a page, requiring a destination would force one to be invented for it —
and the row would then carry TWO controls with two states: a link taking the current-page fill
whenever the reader is anywhere inside the section, and a 16px chevron beside it that opens the
list.

**Omitting `href` makes the whole row the toggle.** Not a link with a better chevron — a single
`button aria-expanded` carrying the icon, the label, any badge and the chevron, with hover treatment
and no selected state. Two consequences:

- **it is never current.** `aria-current` says "this is the page you are on", and a row that is not
  a page can never be one. `-002` pins it on the page of a CHILD, with the child's own mark as its
  positive control, so a navigation that simply stopped marking anything could not satisfy it.
- **its accessible name is its own label**, read with the state `aria-expanded`
  already announces. `expandLabel` / `collapseLabel` name the small chevron
  beside a link, where "Data" alone would not say what the control does; a row
  whose visible text is its name needs no second one, and an `aria-label` there
  would shadow the words on the screen.

**`-003` is the control for the whole feature.** A parent that declares an href navigates, marks,
and keeps its chevron — which is what stops the other three being greened by a change that simply
turned every parent into a toggle.

**Neither href nor children is refused at boot.** That row is neither a link nor
a control: rendered, unclickable, and impossible for the decoder to catch on its
own, because every remaining field on it is legal.

### The label-less group (APP-PAGES-SIDEBAR-UNLABELLED-001 … -004)

A landing page is not a section of the navigation; it is the way back out of every section. An app
wants that row above the first heading, and two ways of writing it by hand are worse than a group
without a label:

1. **Groups render BEFORE authored children** (`structural-components.tsx`), so
   an authored `link` child lands underneath every group, never above the first.
2. **A hand-rolled anchor gets none of the shared treatment.** The current-entry
   fill comes from `computeSidebarEntryClasses`, the client mark from
   `SidebarCurrentIsland` over `a[data-sidebar-entry]`, and the rail's row rules
   are descendant rules on `data-sidebar-root`. A link outside that root is
   styled by hand and stays stale after an in-app navigation.

**`label` is optional, and omission is the whole feature.** No sentinel, no second key: a group that
states no category name does not have one.

**A label-less group is not a landmark, and that is what makes it safe.** It
emits no heading, no `nav` and no `data-sidebar-group` wrapper; its entry list
renders directly into `[data-sidebar-root]`, where the rail's descendant rules
and the client tracker's `a[data-sidebar-entry]` selector already reach it. The
`aria-label=""` hazard that refused the earlier candidate cannot arise here,
because the renderer computes an accessible name only where it emits a `nav`
(`run.landmark ?? first?.label ?? ''`) and this shape emits none. There is no
empty accessible name because there is no named element.

There is no `sidebar.home` key: the row it would hold is the single item of a label-less first
group.

**`headingLevel` on a label-less group is refused at boot.** Such a group would sit inside a named
landmark and render `<h2>{label}</h2>` with no label — an **empty heading**, which
heading-navigation lands on and which announces nothing. The message locates the group by its
position, since it has no name to quote.

**`landmark` on a label-less group is legal, and useful.** `landmark` is a non-empty string whenever
present, so it carries its own accessible name. It buys a real shape: an unlabelled run of entries
leading a named landmark, contributing entries to it without contributing a heading.

**The control is the same navigation with the label put back.** `-003` boots a
second page whose first group carries `label: Overview` and is otherwise
identical, and measures two landmarks and two group wrappers against the
label-less page's one — same links, same order. A change that simply stopped
emitting group landmarks altogether would satisfy `-001` and fail this.

### The icon rail (APP-PAGES-SIDEBAR-RAIL-001 … -004)

A sidebar wide enough to read costs a laptop roughly a quarter of its width, and the surface next to
it is usually the one the reader came for. Narrowing the aside through `className` alone leaves a
56px strip of clipped words.

**`rail: { below: <breakpoint> }` is ONE key carrying THREE consequences**, for
the same reason `table.layout` is one key rather than four: an author who gets
two of them has a broken navigation, not a half-dressed one.

1. the sidebar takes the design system's rail width rather than the one it was
   authored with — 56px, not an author's choice, because the number has to hold
   an icon and nothing else;
2. entry labels, entry badges and group headings stop being PAINTED, while
   staying in the accessibility tree and gaining a `title` so a pointer reader
   can still name a row;
3. each entry centres its icon in that width.

**The labels are hidden from the paint, never from the document.** An entry
whose accessible name changed with the viewport would be a link that a deep
link, an operator runbook and a test assertion can each reach at one width and
not at another, while the page looks correct in both. This is also why
`-002` does not assert `toBeVisible()` on a label: visually-hidden text is
visible to that matcher, so the reading would pass either way. It measures the
label's painted width instead, with the same measurement taken above the
breakpoint as its positive control.

**`-003` is the control for the whole feature** — it is why the other three cannot be greened by a
change that simply narrowed every sidebar. **`-004` asserts the rail width FIRST**, before reading
the tab order and the current mark: both are already true of an ordinary sidebar, so without that
precondition the test would be vacuous.

**A rail is not a drawer.** It stays present, stays a landmark, and stays in the
tab order. An app that wants the sidebar to LEAVE the layout on a phone and come
back behind a button is describing a different affordance; the two compose,
because the drawer is the frame's behaviour and the rail is the navigation's.

**`below: mobile` is refused at boot.** `mobile` is the base rather than a
breakpoint, so "below mobile" is the empty range and the rail would never
render — on every page, with nothing logged.

### A fetched entry is marked like an authored one (APP-PAGES-SIDEBAR-GROUPS-020, -021)

A fetched entry is matched against the request path by the rule an authored entry follows, `exact` by default and `prefix` when the source declares `activeMatch: prefix`. When several entries match, the one with the longest href is current, so the navigation names the page the reader is on once, rather than the section around it: on `/engineer/projects/harbour-wall` the fetched entry linking there is current, and the authored section entry `{ href: /engineer, activeMatch: prefix }` is not.

### One current entry among authored ones (APP-PAGES-SIDEBAR-GROUPS-027)

The longest-href rule of `-020` holds among authored entries too, at every level: of the entries matching the address, the one with the longest href is the current page, and the others are not. On `/section/child`, the `{ href: /section/child }` entry is current and the `{ href: /section, activeMatch: prefix }` entry beside it is not. A prefix parent whose sub-entry is the page gives the mark to that sub-entry, while its list still opens on arrival, since the reader is inside its section. Entries whose hrefs are equal and both match keep the mark together: they name the same address. The mark is the same before and after hydration.

### The ink of a resting entry (APP-PAGES-SIDEBAR-GROUPS-018)

Reference: shadcn/ui Sidebar

An entry is a link, and a link takes the app's primary as its ink unless something says otherwise. In shadcn/ui's Sidebar the menu button says otherwise: every entry is written in the sidebar's foreground, and the current one alone is set apart, by the accent fill. In an app whose primary is a strong colour, the navigation therefore keeps one ink.

`-018` reads the inks against an app with a pink primary: a resting entry, and its icon, are not painted in the primary; the entry is written in the sidebar's foreground; and the accent fill is on the current entry only. The icon of a resting entry may be quieter than its label; the criterion only requires that it is not the primary.

### Implementation Notes

- **Each group is a landmark named by its label (`-005`).** One unnamed `nav` around every group would make a screen-reader user cycling landmarks read all of it to find the section they want.
- **The active mark is resolved SERVER-SIDE**, like `resolveDerivedBreadcrumbs`: a pre-pass in `render-page` has the request path in hand. The entry carries `aria-current="page"`, so "where am I" is answerable without relying on colour.
- **A translated `href` is matched after it resolves (`-011`).** An entry declared `href: $t:href.portal.invoices` resolves to `/varendouce/factures` in French and `/en/varendouce/factures` in English; the current-entry match compares the request path with that resolved address, never with the raw key, so a multi-language app does not have to choose between a localised link and the current-entry mark. The spec turns browser-language detection off so the unprefixed path renders in the default language.
- **The mark survives an in-app navigation**: moving it after a client-side move is the nav island's job, not the renderer's.
- **A pinned footer needs no schema.** Groups render before authored children, so an operator bar is a trailing `container` child with `mt-auto`; a dedicated `footer` slot would need a component-valued field inside `sidebarFields`, which cannot reference the component union without a cycle.
- The "neither items nor source" rule lives in `collectPageBindingViolations` rather than on `SidebarGroupSchema` itself: a `Schema.check` wraps the node it guards, which drops the node's published `$defs` entry. That file explains the mechanism at the point a future author will look for it.
- **A label-less group owns no landmark**, so `landmarkNameCollisionViolations` leaves it out of the comparison.
- **`data-sidebar-group` and `data-sidebar-source` are computed from `group.label`** (`sidebar-groups.tsx`), so both are absent on a label-less group; the absence of `data-sidebar-group` is what `-001` measures.

### On the shadcn/ui anatomy

Reference: shadcn/ui Sidebar

The sidebar is drawn with shadcn/ui's anatomy. By default it does not collapse, it is the plain `sidebar` variant, and it stands on the left. Each part is named on `data-slot` beside the names it already had (`-013`):

- `sidebar` on the box, painted with the sidebar's own ground and foreground colours (`--sidebar`, `--sidebar-foreground`);
- `sidebar-content` on the navigation root, which keeps `data-sidebar-root`;
- `sidebar-group` on each group, which keeps `data-sidebar-group` and `data-sidebar-landmark`, and `sidebar-group-label` on its heading;
- `sidebar-menu` on each group's list and `sidebar-menu-item` on each of its items;
- `sidebar-menu-button` on each top-level entry, which keeps `data-sidebar-entry`;
- `sidebar-menu-badge` on an entry's badge, which stays a `badge` component.

The current entry keeps `aria-current="page"` and also states `data-active`; it is painted on the sidebar's accent ground in its accent foreground (`--sidebar-accent`, `--sidebar-accent-foreground`), where the other entries are not. The disclosure's parts are named in `US-PAGES-NAVIGATION-SIDEBAR-DISCLOSURE`, the phone drawer's menu button in `US-PAGES-NAVIGATION-SIDEBAR-DRAWER`.

Every `data-*` name, role and accessible name stays, and so do the part keys `design.components.sidebar` styles (`nav`, `link`, `groupLabel`, `badge`, `states.current`).

### Collapse that survives a reload (APP-PAGES-SIDEBAR-PERSIST-001 … -002)

Reference: shadcn/ui Sidebar

The rail collapses a sidebar by breakpoint; the READER can also collapse it, with a trigger or Cmd/Ctrl+B, to an icon strip (`collapsible: icon`) or off the canvas (`collapsible: offcanvas`). A reader who collapses it once expects it to stay collapsed on the next page and the next visit, so the choice is always kept in the `sidebar_state` cookie, as in shadcn/ui. There is no key for it: a config that writes `persist` is refused at load (DEC-1620). `collapsible` defaults to `none`, a sidebar that does not collapse.

**The cookie is read on the server, never fetched.** The page is served with the sidebar already in the state the reader left it, so a collapsed sidebar never paints expanded and then snaps shut; and there is no API route. `-001` therefore reads the served HTML for the collapsed state before any script runs, and reads the live sidebar after the reload too. `-002` holds the refusal of a sidebar that writes `persist`.

Their regression steps are a story block of the file's main regression (`APP-PAGES-SIDEBAR-PERSIST-REGRESSION`).

Declared once as a reusable component, then placed on any page by its name:

```yaml
components:
  - name: workspace-nav
    type: sidebar
    collapsible: icon
    trigger:
      label: Collapse navigation
    groups:
      - label: Workspace
        items:
          - { label: Inbox, href: /inbox, icon: inbox }
          - { label: Projects, href: /projects, icon: folder }
```

### Collapsing, placing and framing the sidebar (APP-PAGES-SIDEBAR-COLLAPSE-001 … -007)

Reference: shadcn/ui Sidebar

shadcn/ui's Sidebar can be folded by its reader: to an icon strip (`collapsible: icon`) or off the page (`collapsible: offcanvas`), with a trigger and with Cmd/Ctrl+B. It can sit on either side, float off the page edge or inset the page beside it, and carry a thin rail along its edge that folds it too. The keys: `collapsible: offcanvas | icon | none` (default **`none`**, where shadcn's default is `offcanvas`); `trigger: { label, shortcut }` (the shortcut is on by default and inert while `collapsible` is `none`); `side: left | right` (default `left`); `variant: sidebar | floating | inset` (default `sidebar`); and `railHandle` (default `false`, named so because `rail` already means the breakpoint icon rail above). A fold survives a reload (`-PERSIST-001`).

`-GROUPS-012` holds the group `action` (shadcn's SidebarGroupAction): `{ icon, label, href }`, drawn as an icon button in the heading row, never as an entry of the group. It is a link only, so `href` is required. The entry's own action, `menuAction`, is held by `US-PAGES-NAVIGATION-SIDEBAR-ENTRY-PROPS`; `header` and `footer` by `US-PAGES-NAVIGATION-SIDEBAR-SECTIONS`; the loading skeleton of a fetched list by `US-PAGES-NAVIGATION-SIDEBAR-DISCLOSURE`.

The regression steps of criteria `COLLAPSE-001`–`-007` and `GROUPS-012` are story blocks of `APP-PAGES-SIDEBAR-GROUPS-REGRESSION` (`APP-PAGES-SIDEBAR-COLLAPSE-REGRESSION` and `APP-PAGES-SIDEBAR-GROUPS-REGRESSION-8`). The state is read from shadcn's `data-state`, `data-collapsible` and `data-variant`, the rail from `data-sidebar="rail"`, placement from measured boxes. Widths are polled, because the sidebar animates as it folds; where a floating sidebar's panel stands is read on shadcn's inner `data-sidebar="sidebar"` surface, since its outer box stays against the page edge; and a group action is "to the right of the heading" when it starts after the heading's text, because the heading row itself is full width.

Declared once as a reusable component, then placed on any page by its name:

```yaml
components:
  - name: project-nav
    type: sidebar
    collapsible: icon
    trigger:
      label: Collapse navigation
    side: right
    variant: floating
    railHandle: true
    groups:
      - label: Projects
        action: { icon: plus, label: New project, href: /projects/new }
        items:
          - { label: Harbour renovation, href: /projects/harbour }
```

### Entries that open a menu, and a sidebar folded by default (APP-PAGES-SIDEBAR-MENU-001, APP-PAGES-SIDEBAR-PERSIST-003)

Reference: shadcn/ui Blocks `sidebar-06` and `sidebar-09`

Both criteria are planned: neither key exists in the schema.

**An entry that opens a menu (`-MENU-001`).** shadcn's `sidebar-06` lists each documentation section as a row that opens the section's pages as a dropdown: the row IS the sidebar's menu button, and the menu hangs off it. The planned key is `menu` on a sidebar entry (`groups[].items[]`), a list of `{ label, href, icon? }`, exclusive with `href` and `children` (an entry holding two of them is refused at boot, naming the entry). The sidebar already draws every entry as a `sidebar-menu-button` in a `sidebar-menu-item`, with its icon, badge, rail tooltip and keyboard order, so the entry only gains what it opens. The row carries `aria-haspopup="menu"` and `aria-expanded`, it is not a link and never carries the current mark (the page it leads to is in the menu), and the menu is shadcn's `dropdown-menu-content` with one `menuitem` per page. An as-child trigger slot on `dropdown-menu` is not the way: the author would rebuild the sidebar's own row by hand, outside the `sidebar` component, without the rail, the current mark rules and the group landmark.

**A sidebar folded on a first visit (`-PERSIST-003`).** A sidebar is served folded only once its reader folded it and the `sidebar_state` cookie says so (`-PERSIST-001`). The planned key is `defaultOpen` on a collapsible sidebar, a boolean, default `true`, shadcn's own name, inert while `collapsible` is `none`. The cookie still wins once written: a reader who unfolds a sidebar declared folded is served it unfolded on the next load.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` → `SidebarNavItemSchema.activeMatch`, `SidebarNavItemSchema.badge`, `SidebarBadgeSourceSchema`
- **Schema**: the same file → `SidebarRailSchema`, `sidebarFields.rail`
- **Schema**: the same file → `sidebarLinkFields` (the two levels that require a destination) and `SidebarNavItemSchema.href` (the one level that does not)
- **Validation**: `src/domain/models/app/pages/sidebar-nav-validation.ts` → `toggleEntryViolations`, `SIDEBAR_LINK_ONLY_FIELDS`
- **Renderer**: `src/presentation/render/registry/sidebar-entry.tsx` → `renderDisclosureEntry` (the row that becomes one button) and `src/presentation/islands/navigation/sidebar-disclosure-island.tsx` (its hydrated twin)
- **Schema**: the same file → `SidebarGroupSchema.label`, which is optional
- **Validation**: `src/domain/models/app/pages/sidebar-nav-validation.ts` → the `headingLevel` rule and `landmarkNameCollisionViolations`
- **Renderer**: `src/presentation/render/registry/sidebar-groups.tsx` → `toLandmarkRuns` and `renderGroupBody`
- **Renderer**: `src/presentation/render/registry/sidebar-entry.tsx` (the entry label span), `src/presentation/render/registry/sidebar-groups.tsx` (the group heading), `src/presentation/design/sidebar-default-classes.ts` (the rail's classes)
- **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar-source.ts` → `SidebarGroupSourceSchema.activeMatch`, the rule each fetched entry is marked by
- **Schema**: `src/domain/models/app/pages/components/system-source.ts` → the rows envelope a `source` reuses
- **Validation**: `src/domain/models/app/pages/page-binding-validation.ts`
- **Renderer**: `src/presentation/render/registry/structural-components.tsx`

---

## Regression Tests

| Spec ID                                 | Workflow                                                                                                                  | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SIDEBAR-GROUPS-REGRESSION`   | A grouped sidebar renders authored and fetched entries as one navigation                                                  | `[ ]`  |
| `APP-PAGES-SIDEBAR-GROUPS-REGRESSION-2` | A railing sidebar collapses below its breakpoint and comes back above it, without losing a name or a tab stop             | `[ ]`  |
| `APP-PAGES-SIDEBAR-GROUPS-REGRESSION-3` | A toggle parent opens its list, marks nothing, and leaves the linking parent beside it navigating                         | `[ ]`  |
| `APP-PAGES-SIDEBAR-GROUPS-REGRESSION-4` | A label-less group leads the navigation with no heading and no landmark, marks its entry current, and rails with the rest | `[ ]`  |
| `APP-PAGES-SIDEBAR-GROUPS-REGRESSION-6` | A reader reads the sidebar badges by their type                                                                           | `[ ]`  |
| `APP-PAGES-SIDEBAR-GROUPS-REGRESSION-7` | A reader of a bilingual portal finds the translated entry marked in both languages                                        | `[ ]`  |
| `APP-PAGES-SIDEBAR-PERSIST-REGRESSION`  | A reader collapses the workspace navigation and finds it collapsed after a reload, unless the author asked it to forget   | `[ ]`  |
| `APP-PAGES-SIDEBAR-COLLAPSE-REGRESSION` | A reader folds the workspace navigation by trigger, shortcut and rail, on a floating sidebar placed right                 | `[ ]`  |
| `APP-PAGES-SIDEBAR-GROUPS-REGRESSION-8` | A project lead starts a project from the action of the Projects group                                                     | `[ ]`  |
| `APP-PAGES-SIDEBAR-GROUPS-REGRESSION-9` | An operator lands on one section and finds the failures open beside it while every other group is folded                  | `[ ]`  |
| `APP-PAGES-SIDEBAR-MENU-REGRESSION`     | A reader opens a section menu from the sidebar, and finds a sidebar declared folded served folded on a first visit        | `[ ]`  |

---

## Coverage Summary

| User Story                         | Title                     | Spec Count             | Status  |
| ---------------------------------- | ------------------------- | ---------------------- | ------- |
| US-PAGES-NAVIGATION-SIDEBAR-GROUPS | Sidebar Navigation Groups | 50                     | Partial |
| **Total**                          |                           | **50 + 11 regression** |         |
