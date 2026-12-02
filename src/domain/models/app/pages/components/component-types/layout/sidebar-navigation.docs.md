# Sidebar Navigation

> The `sidebar` layout component: declarative navigation groups, fetched entries, expanding sections, the current-entry mark, and the icon rail. Moving between pages without a reload has its own article.

A `sidebar` is your app's navigation panel. Declare its `groups` and it renders one navigation landmark of real links. Reference: shadcn/ui Sidebar.

```yaml
- type: sidebar
  groups:
    - label: Overview
      items:
        - { label: Home, href: /, icon: home }
        - { label: Tables, href: /tables, activeMatch: prefix } # stays marked under /tables/…
    - label: Products
      items:
        - { label: All products, href: /products }
      source: # fetched entries come after the written ones
        endpoint: /api/tables/products/records
        rowsKey: records
        labelKey: name
        hrefTemplate: /products/{name}
```

The entry matching the address carries `aria-current="page"`. `activeMatch: exact` is the default. Never put `prefix` on `href: /`: it would mark every page. An `href` written as a `$t:` key matches its address in each language. **Fetched Sidebar Entries** covers `source` in full.

:::details When several entries match the address

- Only the entry with the longest `href` is marked. A prefix section gives the mark to the entry for the page below it, and its list stays open.
- Entries with the same `href` share the mark.

:::

## Badges and styling

`badge` is a word (`Beta`) or a count: `{ endpoint, valuePath, variant }`, with `valuePath` defaulting to `total`.

```yaml
- type: sidebar
  groups:
    - label: Automations
      items:
        - label: Failed runs
          href: /runs?status=failed
          badge: { endpoint: /api/admin/automations/runs?status=failed, variant: destructive } # zero draws nothing
```

`classes`, or `design.components.sidebar` for every sidebar, styles its parts: `inner`, `nav`, `link`, `groupLabel` and `badge`. `states.current.link` styles the current entry.

## Groups and landmarks

Each labelled group is its own landmark. `landmark` folds several groups into one, and `headingLevel` (2 to 6) heads each section inside it.

```yaml
- type: sidebar
  groups:
    - items: [{ label: Back to console, href: /console }] # no label: drawn first, unnamed
    - label: Tables
      landmark: Data
      headingLevel: 2
      collapsible: true # folds behind its label; the current group opens on arrival
      items: [{ label: Customers, href: /tables/customers }]
    - label: Files
      landmark: Data
      headingLevel: 2
      items: [{ label: Uploads, href: /files/uploads }]
```

A group with no label is drawn above the named ones: use it for a way back out, not a hand-written `link` child.

:::details When a group is refused at startup

- A group with neither `items` nor `source`.
- `headingLevel` without `landmark`, or on a group with no `label`. `headingLevel: 1` is refused: the page title is the `h1`.
- Groups sharing a `landmark` that are not listed together.
- Two landmarks with one name, including a `landmark` equal to another group's label.
- `collapsible: true` on a group with no `label`.

:::

## Expanding an entry

`children` under an entry adds sub-entries behind a toggle; an entry's `source` fetches them on first open. An entry with `href` stays a link with a toggle beside it. Without `href`, the whole row is the toggle.

```yaml
- type: sidebar
  groups:
    - label: Data
      items:
        - label: Records
          href: /records
          expandLabel: 'Show tables in {label}' # must carry {label}
          source:
            endpoint: /api/tables
            labelKey: name
            hrefTemplate: /records/{name}
            emptyLabel: No tables yet. # also loadingLabel, errorLabel
            loading: skeleton
        - label: Settings # no href: the row opens its children
          children:
            - label: Profile
              href: /settings/profile
              children: [{ label: Password, href: '/settings/profile#password' }] # third level, always open
```

The disclosure holding the current page opens on arrival.

:::details When an entry is refused at startup

- `children` and `source` on one entry. Choose one.
- `defaultExpanded`, `expandLabel`, `collapseLabel` or `childrenProps` on an entry with nothing to expand.
- An `expandLabel` or `collapseLabel` without `{label}`.
- An entry with no `href` below the top level, or with neither `href` nor `children` nor `source`.
- `activeMatch`, `expandLabel` or `collapseLabel` on a row with no `href`: it is never the current page, and its label is its name.
- A third level with disclosure fields or a `source`, or `childrenProps` without `children`.
- A props bag (`items[].props`, `childrenProps`, `source.itemProps`) naming `href`, `class`, `className`, `aria-current`, `aria-expanded` or `aria-controls`. Use it for stable `data-*` names instead.

:::

## Showing an entry only where it belongs

`showWhen: { section: /handbook }` keeps an entry at that path and below, and removes it elsewhere. `capability` (`admin-console`, `administer-accounts`, `edit-operations`) removes it, with its children, for a caller without that power. Both combine by AND; a value outside the three is refused.

## Folding, placing and framing

`collapsible: icon` folds the sidebar to its icons, `offcanvas` slides it away; `none` (the default) never folds. Control or Command with B folds it, and the fold is remembered in the `sidebar_state` cookie.

```yaml
- type: sidebar
  collapsible: icon
  trigger: { label: Toggle sidebar, shortcut: false } # shortcut false turns off Ctrl/Cmd+B
  railHandle: true # a thin edge that folds it when pressed
  side: right
  variant: floating # or sidebar (default), inset
  header: [{ type: text, content: Acme workspace }]
  footer: [{ type: link, content: Account, props: { href: /account } }] # marked current on its page
  groups:
    - label: Projects
      action: { icon: plus, label: New project, href: /projects/new } # also menuAction on an entry
      items: [{ label: Harbour wall, href: /projects/harbour-wall, icon: folder }]
```

Beside the page, the sidebar fills the screen height and stays put while the page scrolls; its groups scroll between the header and the footer.

## Narrow screens: `rail` and `drawer`

`rail: { below: xl }` shrinks the sidebar to a 56px column of icons below the breakpoint; give every entry an `icon`. Labels stay for screen readers and as tooltips. `drawer: { below: md }` replaces it with a menu button that opens the groups in a panel.

```yaml
- type: sidebar
  rail: { below: xl } # icons on a laptop
  drawer: { below: md, label: Menu } # a menu button on a phone
  groups:
    - label: Data
      items:
        - { label: Tables, href: /tables, icon: table }
        - { label: Files, href: /files, icon: folder }
```

`below` is strict: at the breakpoint and above, the full sidebar shows. The drawer's close button reads "Close menu"; rename it with `sovrium.sidebar.drawerClose`. On a folding sidebar the menu button is an icon; `showLabel: true` adds its name.

:::details When `rail` or `drawer` is refused

- `below: mobile` is refused: `mobile` is the base, so the range below it is empty. Use `sm`, `md`, `lg`, `xl` or `2xl`.
- A `drawer.below` at or above `rail.below` is refused: the drawer must own the narrower range.
- A reader whose browser runs no scripts keeps the full sidebar at every width.

:::

Every sidebar link moves to its page without reloading the document. The current-entry mark follows every move, including one your own script makes. **Client-side Navigation** has the details.

## Configuration

<!-- sovrium:options type:sidebar depth=6 -->
