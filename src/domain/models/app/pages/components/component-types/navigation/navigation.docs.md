# Navigation Components

> The seven types that move a reader around: navigation-menu, dropdown-menu, context-menu, menubar, command, notification-bell and pagination.

These components move a reader around: a site menu, dropdown and right-click menus, a menu bar, a command palette, a notification bell and page numbers. Breadcrumbs have their own page, **Breadcrumbs**.

```yaml
components:
  - type: navigation-menu
    navItems:
      - { label: Home, href: / }
      - label: Products
        children:
          - { label: Catalog, href: /catalog, description: 'Browse everything' }
```

## `navigation-menu`

A site menu where an item can open a panel of links. Reference: shadcn/ui Navigation Menu. Each item takes `label`, `href`, `description` (a second line in the panel), `icon`, `target`, `rel` and `children`. The links work before scripts load, so search engines reach them. `openOnHover` also opens a panel on hover.

`layout: bottom-bar` draws the menu as a phone's tab bar, fixed to the bottom of the screen:

```yaml
- type: navigation-menu
  layout: bottom-bar
  responsive: { md: { visible: false } } # phones only
  props: { aria-label: Sections }
  navItems:
    - { label: Inbox, href: /inbox, icon: inbox }
    - { label: Tasks, href: /tasks, icon: check-square }
```

:::details When a menu item is refused or not drawn

- A menu holds two levels. A child's own `children` are not drawn; `sovrium validate` and startup print a warning naming them.
- A `bottom-bar` with more than five items, or with `children`, is refused at startup.

:::

<!-- sovrium:options type:navigation-menu depth=3 -->

## `dropdown-menu`

A menu that opens from a button. Reference: shadcn/ui Dropdown Menu. `triggerLabel` (`Menu` by default) names the button; `children` draw inside it, such as an avatar and a name. The rows are `menuItems`.

```yaml
- type: dropdown-menu
  triggerLabel: Orders
  menuItems:
    - { label: Export orders, action: { type: automation, name: export-orders } }
    - label: Check for new orders
      action:
        type: fetch
        method: GET
        url: /api/tables/orders/records
        onSuccess: { type: toast, message: Orders are up to date }
```

A row's `action` runs as a button's would: `navigate` (an `http(s)` address opens a new tab), `auth` with `method: logout`, `toast`, `automation` (with `await: true` it waits and shows `onError` on failure), and `fetch` (`mode: download` saves the file). `{ action: openImport, table }` opens a table's import, for readers who may create records there.

Style the open panel and its rows with the `content` and `item` parts: `classes: { parts: { content: 'rounded-none', item: 'border-l-4' } }`. A class on `root` does not reach the panel.

### Toggle, radio and heading rows

`toggle: checked` or `unchecked` draws a switch the reader flips without closing the menu. Rows sharing a `radioGroup` form one choice, and `heading: true` draws a group title. These hold a starting position in the reader's browser; nothing is saved.

```yaml
menuItems:
  - { label: Row density, heading: true }
  - { label: Compact, radioGroup: density }
  - { label: Comfortable, radioGroup: density, toggle: checked }
  - { separator: true }
  - { label: Show archived, icon: archive, toggle: unchecked }
```

`{ type: theme, value: light | dark | system }` rows switch the colour theme and remember it, like a `theme-toggle`. A run of them is one radio group.

A `dropdown-menu` row takes a button's `hiddenWhenRead` and `disabledWhenRead` (see **Button Conditions & Outcomes**). A menu left with nothing to choose draws no button.

:::details Rows that are ignored or refused

- An `action` beside `toggle` is ignored: flipping never runs anything.
- `toggle` on a `separator` row is ignored.
- `openImport` inside a sub-menu is refused at startup. Make it a top-level row.
- The `theme` action works on menu rows only, not on buttons.

:::

<!-- sovrium:options type:dropdown-menu depth=3 -->

## `context-menu`

A right-click menu on its `children`. Reference: shadcn/ui Context Menu. Its rows take the same shape as a dropdown's.

<!-- sovrium:options type:context-menu depth=3 -->

## `menubar`

An application menu bar (File, Edit, View), each entry opening a menu of the same row shape. Reference: shadcn/ui Menubar.

<!-- sovrium:options type:menubar depth=3 -->

## `command`

A keyboard-first palette: one input, results from the sources the page declares. Reference: shadcn/ui Command. It lists only the pages the reader may open, and finds records in the tables she may read.

```yaml
- type: command
  groups:
    - label: Help
      items:
        - { label: Documentation, href: /docs, icon: book-open, shortcut: ['G', 'D'] }
        - label: Ask "$query" about this app # $query is what the reader typed
          href: /?q=$query
          emptyLabel: Ask a question
```

`groups` replaces the built-in actions. Typing narrows items by their label, `description` or group name. An item runs its `href` or an `action` (`toast` or `navigate`). Groups and items take `visibility`, and one whose conditions fail is left out of the page.

In search mode (`search`), your groups show above the results and the pages your sidebar names are matched too. Pointed at `/api/admin/search`, it searches only the kinds of data the app declares.

:::details When the palette is refused or offers less

- `type: command-palette` is refused with a message naming `command`. Rename the `type`.
- A page in your own `props.pages` that the reader may not open is dropped for her.
- **Create new record in** is offered only for tables she may create in.
- While nothing is typed, a `$query` item shows its `emptyLabel`, or nothing.

:::

<!-- sovrium:options type:command depth=3 -->

## `notification-bell`

The signed-in reader's notifications: a button with her unread count and a list of the latest (20 by default, `limit`). It reads the store the app's `notifications` key declares and updates without a reload. Clicking a notification marks it read and opens its record. Signed-out visitors get no bell.

```yaml
- type: notification-bell
  emptyLabel: You're all caught up
  sourceHrefs: { tickets: /tickets/{recordId} } # where each table's records open
```

A notification about a table missing from `sourceHrefs` opens nothing.

<!-- sovrium:options type:notification-bell -->

## `pagination`

Page numbers for a list or table. Reference: shadcn/ui Pagination. `totalPages` and `currentPage` say where the reader is, and `siblingCount` how many numbers show around the current one.

```yaml
- type: pagination
  totalPages: 12
  currentPage: 4
  paginationVariant: simple # Previous and Next only; icons for icon buttons
  previousLabel: Newer articles
  nextLabel: Older articles
```

<!-- sovrium:options type:pagination -->
