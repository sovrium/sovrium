# Tabs Container

> **Feature Area**: Pages - Tab Container Component
> **E2E Specs**: `specs/pages/layout/tabs-container/`

---

## Overview

Sovrium pages can include tab container components that organize content into switchable panels. Only the active panel is visible. Tabs support vertical orientation and keyboard navigation. The tabs component is a page section (`type: 'tabs'`) whose tab STRIP is declared as `panels[]` — one entry per tab, each carrying `id`, `label`, `description`, `disabled` and an optional `body` string. A panel's BODY is either that `body` string or the index-aligned entry of the component's own `children`: `panels[i]` names the tab that shows `children[i]`.

**Competitive context**: Notion's toggle sections, Webflow's Tabs widget, and Retool's Tabbed Container all provide tabbed content organization. Sovrium's approach uses the existing component children pattern, making tabs composable with any other section type (data tables, galleries, forms, etc.) without custom code.

---

## US-PAGES-LAYOUT-TABS-CONTAINER-001: Tab Container

**As a** developer,
**I want to** add a tabs container to a page,
**so that** I can organize content into switchable panels.

### Configuration

```yaml
pages:
  # `PageId` is a STRING — `id: 8` fails validation with
  # "Expected string, actual 8".
  - id: '8'
    name: product-detail
    path: /products/:slug
    components:
      - type: tabs
        # `defaultTab` is a TOP-LEVEL field on `tabs` (sibling of `children`), not
        # a `prop` — and it matches a panel **id**, never an index or a caption.
        defaultTab: overview
        # The tab STRIP. `panels[i]` names the tab that shows `children[i]`.
        panels:
          - id: overview
            label: Overview
          - id: reviews
            label: Reviews
          - id: specifications
            label: Specifications
            disabled: true
        # The panel BODIES, in the same order. Three panels, three children.
        children:
          - type: container
            children:
              - type: text
                content: 'Product overview content here...'
              - type: image
                props:
                  src: '$record.image'
          - type: table
            dataSource:
              table: reviews
              filter:
                - field: productId
                  operator: eq
                  value: '$record.id'
          - type: text
            content: 'Coming soon...'
```

**What this example is careful about**:

- **`defaultTab` sits at the top level and takes an id.** `props` is an open record, so a
  `props.defaultTab` validates and does nothing; and the value is a panel id, never an index. The
  resolver is `items.find((item) => item.id === defaultTab)`.
- **Every panel declares an explicit `id`.** Where a panel omits one, the id is derived by
  slugifying its caption — so a `$t:` caption yields something like `t-apps-crm-name`, and a
  `defaultTab` naming the caption matches nothing and silently falls back to the first panel. An
  explicit id is also the only one that survives a caption rewrite.
- **`panels` and `children` are the same length.** The first panel's body is a `container` wrapping
  two components, rather than two entries, because the alignment is positional and one panel gets
  exactly one slot. Declaring a different number of each is refused — see
  [The positional alignment, and what it refuses](#the-positional-alignment-and-what-it-refuses).

A caption is `label` on the panel entry. It may be a `$t:` reference; see [Translatable tab
captions](#translatable-tab-captions).

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                 | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-TABS-001                | `type: 'tabs'` is a valid component type in page components                                                                                                               | ✅     |
| APP-PAGES-TABS-002                | An entry of `tabs.panels[]` renders a tab trigger and its body                                                                                                            | ✅     |
| APP-PAGES-TABS-003                | Every entry of `panels[]` renders a tab button, whether its body is a `body` string or a child component                                                                  | ✅     |
| APP-PAGES-TABS-004                | The caption routes to the tab trigger, so a panel's own text names its tab                                                                                                | ✅     |
| APP-PAGES-TABS-005                | Top-level `defaultTab` sets the initially active tab, matched by panel **id** (not index, not caption)                                                                    | ✅     |
| APP-PAGES-TABS-006                | `disabled: true` on a panel entry makes the tab non-clickable                                                                                                             | ✅     |
| APP-PAGES-TABS-011                | Code inside a tab panel is syntax-highlighted, and its copy button works after the panel is activated                                                                     | ✅     |
| APP-PAGES-TABS-012                | The default panel's real content is present in the server-rendered HTML, not a loading skeleton                                                                           | ✅     |
| APP-PAGES-TABS-013                | A `$t:` tab caption renders translated in every locale, and its derived id does not move with the locale                                                                  | ✅     |
| APP-PAGES-TABS-014                | A panel entry's `description` renders as a second line on the trigger                                                                                                     | ✅     |
| APP-PAGES-TABS-015                | A described trigger keeps the label alone as its accessible name, with the description associated via `aria-describedby`                                                  | ✅     |
| APP-PAGES-TABS-020                | Declaring a different number of `panels` and `children` is refused by name at decode                                                                                      | ✅     |
| APP-PAGES-TABS-023                | Each panel's markup is carried exactly once, never both in the document and in the island props                                                                           | ✅     |
| APP-PAGES-TABS-024                | The addressed panel is in the server-rendered document even when its body is an island host                                                                               | ✅     |
| APP-PAGES-TABS-025                | A panel nobody addressed does not travel in the first response at all, but is fetched on activation                                                                       | ✅     |
| APP-PAGES-TABS-BASIC-REGRESSION   | User can complete full tab container workflow                                                                                                                             | ✅     |
| APP-PAGES-TABS-BASIC-REGRESSION-2 | A tab set ships each panel once, and ships the addressed one whatever it holds                                                                                            | ✅     |
| APP-PAGES-TABS-033                | The active tab label reaches 4.5:1 on its background in both schemes, whatever `primary` the app declares                                                                 | ✅     |
| APP-PAGES-TABS-BASIC-REGRESSION-3 | A reader picks an install method from tabs whose active label stays legible                                                                                               | [ ]    |
| APP-PAGES-TABS-034                | `tabsVariant: line` draws the line tab list and behaves as the default list does; a tab set without it keeps the default list                                             | ✅     |
| APP-PAGES-TABS-LINE-REGRESSION    | A workspace admin moves through the settings drawn as a line tab list                                                                                                     | [ ]    |
| APP-PAGES-TABS-036                | A panel with a `count` reads `Label · N` on its trigger, counting the records of its table that match its filter, and the figure is part of the trigger's accessible name | ✅     |
| APP-PAGES-TABS-037                | `countLabel` writes its `one` word after a count of 1 and its `other` word after any other count                                                                          | ✅     |
| APP-PAGES-TABS-038                | A count of 0 draws the bare label, unless `showZero` asks for the figure                                                                                                  | ✅     |
| APP-PAGES-TABS-040                | On a page bound to one record a panel label reads `$record.<field>`, resolved on the server, and no token reaches the document                                            | ✅     |
| APP-PAGES-TABS-041                | A count over a table the reader may not read draws the bare label, with no figure and no error                                                                            | ✅     |
| APP-PAGES-TABS-042                | On a page with a route parameter, a count filtered on `$param.<name>` counts the rows of the record the address names, and the token never reaches the browser            | ✅     |
| APP-PAGES-TABS-044                | A tab set that is not an address carries only ids and labels in its island props; each panel is in the document once, and opening a tab needs no request                  | ✅     |
| APP-PAGES-TABS-045                | A panel `body` is text: a route value it names, and markup its author typed, are shown as written in every panel, and never become elements                               | ✅     |
| APP-PAGES-TABS-046                | In a tab set that is an address, the panel the address opens on the server and a panel fetched when opened both show their `body` as text                                 | ✅     |

### Counted tabs (APP-PAGES-TABS-036 .. -041)

A strip of tabs can read "Editor · 2", "Health · 1 problem", "Activity · 3" and keep the tab semantics, the keyboard and the panel pairing. A panel takes `count`, the same table binding a `kpi` takes (`table`, `filter`, `view`); `countLabel: { one, other }` names what is counted, and `showZero` keeps a zero visible. The count is read as the reader, through the table's row rules: a table the reader may not read draws the bare label, so the strip never says how many hidden rows exist.

```yaml
pages:
  - name: app
    path: /apps/:id
    dataSource: { table: apps, mode: single, param: id }
    components:
      - type: tabs
        panels:
          - { id: editor, label: 'Editor · $record.pending_changes' }
          - id: health
            label: Health
            count:
              table: problems
              filter: [{ field: state, operator: eq, value: open }]
            countLabel: { one: problem, other: problems }
            showZero: true
        children:
          - { type: text, content: Unpublished changes }
          - { type: text, content: Checks }
```

### The positional alignment, and what it refuses

**APP-PAGES-TABS-020.** `panels[i]` names the tab that shows `children[i]`. Declaring a different
number of each is **refused by name at decode**, because a positional off-by-one puts the wrong body
under every tab after the mistake and nothing on the rendered page says so — the tabs still switch,
the panels still paint, and the reader gets the previous feature's config under the next feature's
name.

Two shapes are legal and need no `children` reasoning at all:

- **Every panel carries its own `body` string** → declare no `children`. The rule only compares the
  two arrays when both are present.
- **Every panel's body is a component** → one `children` entry per panel, in order.

#### Mixing the two body forms

Because the alignment is positional, a tab set that MIXES string bodies and component bodies gives
**every** panel a `children` slot, including the ones whose body is a string — and those slots are
never read, since `body` wins.

Two alternatives were rejected:

- an explicit `childIndex` per panel, which puts the correlation back in the author's hands — the
  same class of mistake, moved rather than removed;
- a "children may be shorter" rule, which only works when every string-bodied panel happens to come
  last, and silently mis-aligns when one does not.

### Rich tab triggers: a caption and a second line

**APP-PAGES-TABS-014 / -015.** `description` on the panel entry adds a second line to the trigger,
so a tab set that names nine features can say what each of them _does_ and a reader can compare
them:

```yaml
components:
  - type: tabs
    tabsOrientation: vertical
    defaultTab: tables
    panels:
      - id: tables
        label: Tables
        description: Typed columns, relations and permissions, declared once.
        body: |
          tables:
            - name: invoices
```

`description` is optional, and a panel that omits it draws a one-line trigger, with no empty element
and no extra height.

**The trigger's accessible name stays the label alone.** The description is associated through
`aria-describedby`, never appended to the name, so a trigger is still addressed as `getByRole('tab',
{ name })`. APP-PAGES-TABS-015 pins this with `exact: true`, the only form that can see the
difference: a substring matcher (`{ name: 'Projects' }`) would match a longer name too.

> A `description` a screen reader never announces would be decoration rather than
> information, which is why the association is asserted and not just the
> rendering.

### Server-rendered panel content

The panel open on arrival is real content in the served page, not a skeleton:

- **APP-PAGES-TABS-012 — a tabbed section reads without JavaScript.** The **default** panel's real
  content is rendered server-side, so a crawler and the search index built from the page read it as
  text. A spec asserting this strips `data-island-props` from the response before asserting, or it
  passes vacuously.
- **APP-PAGES-TABS-011 — code inside a tab is highlighted.** Highlighting is a pre-render pass over
  the component tree (`resolvePageCodeHighlights` in
  `src/presentation/render/resolve/code-highlight-resolver.ts`), so the panel's code is highlighted
  wherever its markup travels.

The same test also pins the copy button working in a panel that mounts **after** hydration, which is
why the copy handler is event-delegated rather than bound once at hydration time.

### What a tab set carries (APP-PAGES-TABS-023, -024, -025, -044)

- **APP-PAGES-TABS-023 — a panel is carried once.** The addressed panel's markup appears **exactly once** in the response, as real markup in the **document** and never a second time in the island **props**. A spec asserting this needs three guards or it passes vacuously: the tab set must be shown to be on the page at all, the addressed panel must be shown to be in the document (the count is asserted as **exactly** one), and the markers counted must be byte-identical in both renderings — plain ASCII with no quotes.
- **APP-PAGES-TABS-025 — an addressed tab set fetches the panels nobody opened.** A tab set is an address when its `defaultTab` reads a declared `page.query` property. Its unopened panels are not in the first response; opening one asks the page for that tab set at the new address, with the reader's own session, so the panel is the one a first load at that address would have drawn. The page cache varies on the declared property, so a cached answer is the answer for this panel. Pointers: `src/presentation/render/resolve/tabs-lazy-resolver.ts`, `src/presentation/islands/disclosure/tabs-lazy-panels.ts`.
- **APP-PAGES-TABS-024 — an island-hosted panel is addressed like any other.** A panel whose content carries a `data-island` is in the server-rendered document too, with the region the author named and the prose the server composed around it. `ADMIN-DASHBOARD-ORGANISATION-018` (`specs/admin/console/dashboard/organisation.spec.ts`) is the app-level witness.
- **APP-PAGES-TABS-044 — the props name the tabs; the document carries the panels.** On a tab set
  that is not an address, the island props carry each tab's id, label and trigger metadata and no
  panel markup. Every panel is in the server-rendered host, exactly once, and the island takes each
  panel's markup from there by its id, so opening a tab is a client-side switch with no request back
  to the page. The props of a three-tab set stay under 1 KB.

  The unopened panels travel as an inert `<template data-tab-panel-id="…">` each: not live markup
  the island client would scan before the tabs island mounts (a nested island would mount twice),
  nor visible content before hydration. Spec:
  `specs/pages/layout/tabs-container/tab-container.spec.ts`.

### Translatable tab captions

**APP-PAGES-TABS-013.** A caption written as `$t:apps.crm.name` is resolved when the tab set is
built, the same way the auth-form and crud-form renderers resolve their own built-in labels. An
`accordion` header does the same.

**A caption-derived id comes from the translation KEY, not the resolved text.** Where a panel
declares no `id`, the id is slugified from its caption. Derived from the _translated_ caption it
would be `projects` in English and `projets` in French, so a `defaultTab` referencing it could match
in one locale and **silently match nothing in the other**. The key is locale-invariant. Authors
should still set `id` explicitly: an explicit id is the only one that also survives a caption
rewrite.

### What a tab set does not have

There is no per-tab icon and no URL hash synchronization. A tab set is made linkable by binding `defaultTab` to a declared `page.query` property. An unknown key under `props` validates and does nothing, because `props` is an open record: every tab option is a top-level field of `tabs` or a field of a `panels[]` entry.

### The line variant

Reference: shadcn/ui Tabs

shadcn/ui's Tabs draws its list two ways: the default filled list, and `line`, an underlined row with no fill behind it, which sits better on a page heading. `tabsVariant: default | line` (default `default`) picks one. The variant changes the look only: the keyboard, the selection and the panels behave exactly as they do on the default list, which `-034` checks on the same page as a default tab set.

The regression steps of criterion 034 are the last story block of `APP-PAGES-TABS-BASIC-REGRESSION` (`APP-PAGES-TABS-LINE-REGRESSION`). The tabs select on activation, not on focus: the arrow key moves focus to the next tab and Enter selects it, on the line list as on the default one.

A fragment of a page's `components`:

```yaml
- type: tabs
  tabsVariant: line
  defaultTab: general
  panels:
    - { id: general, label: General, body: Workspace name and time zone. }
    - { id: members, label: Members, body: Invite people and set their roles. }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/tabs.ts` — `tabsFields` (top-level `tabsOrientation`, `defaultTab`, `panels`) and `TabPanelSchema` (`id`/`label`/`description`/`disabled`/`body`) in the same file. The strip is a `Schema.Struct` on the parent, not a component type: `type: tab-panel` is refused at decode with a message naming `tabs.panels[]`
- **Alignment refusal**: `src/domain/models/app/pages/components/component-types/component-xor-rules.ts` → `LENGTH_RULES` (the `panels`/`children` pair)
- **Retirement message**: `src/domain/models/app/pages/components/component-types/retired-types.ts` (the `tab-panel` entry)
- **Caption + id resolution**: `buildTabsItems` in `src/presentation/render/registry/island-form-components.tsx` (reads `panels[]`, and the caption-slugified id fallback)
- **E2E Specs**: `specs/pages/layout/tabs-container/tab-container.spec.ts`
- **SSR placeholder**: `src/presentation/render/registry/island-tabs-component.tsx` and `island-tabs-ssr.tsx`
- **Highlighting**: `src/presentation/render/resolve/code-highlight-resolver.ts`
- **Dependencies**: APP-PAGES-TABS-011 also depends on the config `code` component emitting Shiki markup at all (`APP-PAGES-CONTENT-029..033`) and on its working copy button (`APP-PAGES-CONTENT-042`)

---

## US-PAGES-LAYOUT-TABS-CONTAINER-002: Tab Behavior

**As a** developer, **I want to** configure how tabs behave — orientation, keyboard navigation, what
works inside a panel — **so that** tabs integrate seamlessly with the page and meet accessibility
requirements.

### Configuration

```yaml
components:
  - type: tabs
    # Both of these are TOP-LEVEL fields on `tabs`, not props.
    defaultTab: dashboard
    tabsOrientation: vertical
    panels:
      - id: dashboard
        label: Dashboard
      - id: settings
        label: Settings
    children:
      - type: text
        content: 'Dashboard content...'
      - type: text
        content: 'Settings content...'
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                    | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-TABS-007                   | Clicking a tab activates its panel content                                                                                                                                                   | ✅     |
| APP-PAGES-TABS-008                   | A panel's content is reachable once that panel is rendered                                                                                                                                   | ✅     |
| APP-PAGES-TABS-009                   | Top-level `tabsOrientation: 'vertical'` renders tabs vertically (`aria-orientation="vertical"`)                                                                                              | ✅     |
| APP-PAGES-TABS-010                   | Keyboard navigation: arrow keys move between tabs, Enter/Space activates                                                                                                                     | ✅     |
| APP-PAGES-TABS-016                   | `tabsOrientation` vertical puts the trigger column beside the panel from `md` up, and stacks it below `md`                                                                                   | ✅     |
| APP-PAGES-TABS-017                   | A vertical tab set spans its whole container instead of shrink-fitting inside a duplicate of its own layout                                                                                  | ✅     |
| APP-PAGES-TABS-018                   | The default panel's content keeps the same column before and after hydration: the section does not repaint                                                                                   | ✅     |
| APP-PAGES-TABS-019                   | An author `className` on a `tabs` node applies to the server-rendered markup as well as to the hydrated island                                                                               | ✅     |
| APP-PAGES-TABS-021                   | A tab set declaring `layout: fill` passes the bound through, so a filling grid inside a panel owns its own scroll                                                                            | ✅     |
| APP-PAGES-TABS-022                   | A tab set runs flush to its container edges: first caption and panel body both start at the block edge                                                                                       | ✅     |
| APP-PAGES-TABS-026                   | Switching tabs away and back, then submitting a form in a panel, sends exactly one request through the form's runtime and creates exactly one record                                         | ✅     |
| APP-PAGES-TABS-027                   | A form embedded by `formRef` in the tab open on arrival validates in the page and submits in the background, once, without leaving the page                                                  | ✅     |
| APP-PAGES-TABS-028                   | A form embedded by `formRef` in a tab opened after arrival validates in the page and submits in the background, once, without leaving the page                                               | ✅     |
| APP-PAGES-TABS-029                   | The audio recorder of a form embedded by `formRef` in a tab panel records, and the recording joins the field as a file                                                                       | ✅     |
| APP-PAGES-TABS-BEHAVIOR-REGRESSION   | User can complete full tab behavior workflow                                                                                                                                                 | ✅     |
| APP-PAGES-TABS-BEHAVIOR-REGRESSION-2 | The vertical layout keeps its container and its geometry across hydration                                                                                                                    | [ ]    |
| APP-PAGES-TABS-BEHAVIOR-REGRESSION-3 | A form embedded by `formRef` keeps its client runtime in any tab panel                                                                                                                       | ✅     |
| APP-PAGES-TABS-030                   | The favourite star of a record shown in the tab open on arrival turns on when pressed, and the record joins the reader's favourites                                                          | ✅     |
| APP-PAGES-TABS-031                   | A reorderable list in the tab open on arrival reorders from the keyboard and runs its reorder action                                                                                         | ✅     |
| APP-PAGES-TABS-032                   | A guest comment form in the tab open on arrival checks the guest name in the page before sending, and the visitor stays on the page                                                          | ✅     |
| APP-PAGES-TABS-035                   | Text typed into a box in the open tab before the tab set is interactive is still there, and the box still has the focus, once it is                                                          | ✅     |
| APP-PAGES-TABS-043                   | A `responsive` override names the tab open on arrival at a breakpoint (`responsive: { md: { defaultTab: board } }`): a phone opens the base `defaultTab`, a desktop opens the override's tab | ✅     |
| APP-PAGES-TABS-BEHAVIOR-REGRESSION-4 | A control wired by the page keeps working in the tab open on arrival                                                                                                                         | ✅     |

### A tab set runs flush to its container (APP-PAGES-TABS-022)

**A tab set reserves no gutter of its own.** The first caption of a horizontal strip starts where
the container's content starts, and the active panel's body starts there too — so a tab set placed
under a heading reads as one column with it.

Two paddings are KEPT:

- **The padding between captions.** Only the LEADING edge is given up (`first:pl-0`); every trigger
  keeps its horizontal padding, or the captions abut and the strip reads as one run-on word. The
  spec pins both halves.
- **The panel's VERTICAL padding**, so the first line does not sit hard against the strip's bottom
  border.

**A vertical tab set keeps every trigger's padding.** In a rail, `:first-child` is the TOP trigger,
and taking its left padding away would step it out of line with every trigger beneath it. Its panel
needs no left padding either: the root grid's `gap-6` already separates it from the rail.

**An author who wants the inset writes it** — `design.components.tabs.parts.panel`, or a `container`
around the panel body.

### A grid inside a tab panel can fill (APP-PAGES-TABS-021)

**`table.layout: 'fill'` needs an unbroken chain of bounded flex parents**, and a tab set is a link
in that chain. The `data-island` mount host the tabs renderer emits carries no class of its own, so
that the layout lives on exactly ONE element in each state (`-017` / `-018`); an author cannot reach
that host to bound it.

**`tabs.layout: 'flow' | 'fill'` is the author's way of saying the tab set is
part of the chain.** Under `fill` the mount host, the server-rendered wrapper
and the ACTIVE panel each become a bounded flex column, so the bound reaches a
grandchild grid.

Omitting `layout` leaves the default of `-017` and `-018`. The layout lives on one element per state
under `fill` too: the host gains a column, and the element carrying `computeSsrTabsRootClasses`
before hydration is the element `Tabs.Root` replaces after it.

**Why this is a key and not an inference.** The renderer sees a panel's DIRECT children, and a
panel's grid is rarely one — it is usually wrapped in a container for padding — so detection would
work for the trivial shape and silently not work for the real one. It would also bind every panel in
the set, including a short prose panel; and nothing in the config would then say the tab set is a
fill host.

Like the table's own key, `fill` is a contract about behaviour INSIDE a bounded
parent and does not create the bound: in an ordinary flowing document it
degrades to the natural height.

### One layout, applied once, before and after hydration

**APP-PAGES-TABS-017 / -018 / -019.** The server-rendered markup and the hydrated island lay the
section out the same way, on one element:

- `-017`: the tab set spans the same width as an ordinary block sibling, whatever element produces
  the layout. A layout carried twice, once by the wrapper and once by the tab set inside it, would
  make the set a non-growing item of a copy of itself and shrink-fit;
- `-018`: the panel keeps the same width before and after hydration. The comparison is made on the
  **content column** (padding excluded), because the pre-hydration host and the hydrated `tabpanel`
  carry the same padding at different depths;
- `-019`: an author's `className` reaches the server-rendered wrapper as well as the hydrated
  island, so a width constraint applies from the first paint.

### What `vertical` means

**APP-PAGES-TABS-016.** `tabsOrientation: 'vertical'` orients the _triggers_ into a column
(APP-PAGES-TABS-009, `aria-orientation="vertical"`) and puts that column beside the panel.

From the `md` breakpoint up, the trigger column sits **beside** the panel. Below
`md` it stacks above it, deliberately — a two-line trigger cannot read in a
narrow phone column, and a horizontally-squeezed panel cannot show the config it
exists to show. The separator follows the layout: a bottom border while stacked,
a right border once the column moves alongside.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/tabs.ts` — `tabsFields`, holding the top-level `tabsOrientation` and `defaultTab`
- **Schema**: the same file — `TabsLayoutSchema`, `tabsFields.layout`; and `src/domain/models/app/pages/components/component-types/data/table/layout.ts` for the grid-side half of the contract
- **Renderer**: `src/presentation/render/registry/island-form-components.tsx` (the `tabs` entry: the `data-island` host and the SSR wrapper), `src/presentation/render/registry/island-tabs-ssr.tsx` (`computeSsrTabsRootClasses`), `src/presentation/islands/disclosure/disclosure-default-classes.ts` (`computeTabsRootClasses`, which must stay byte-identical to its SSR twin)
- **Renderer**: `src/presentation/islands/disclosure/tabs-island.tsx` (reads `tabsOrientation`, sets `aria-orientation`, honours `props.disabled` per panel)

---

## Coverage Summary

| User Story                         | Title         | Spec Count            | Status |
| ---------------------------------- | ------------- | --------------------- | ------ |
| US-PAGES-LAYOUT-TABS-CONTAINER-001 | Tab Container | 26 + 4 regression     | ✅     |
| US-PAGES-LAYOUT-TABS-CONTAINER-002 | Tab Behavior  | 19 + 4 regression     | ✅     |
| **Total**                          |               | **45 + 8 regression** |        |
