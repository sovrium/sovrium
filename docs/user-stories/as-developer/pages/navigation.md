# Navigation Components

> **Feature Area**: Pages - Navigation & Menu Components
> **Schema**: `src/domain/models/app/pages/components/index.ts`, `src/domain/models/app/pages/components/shared-schemas.ts`, `src/domain/models/app/pages/components/form-controls.ts`
> **E2E Specs**: `specs/pages/navigation/`

---

## Overview

Sovrium pages support a comprehensive set of navigation and menu components for building application chrome, contextual menus, pagination, and toggleable controls. These components are configured declaratively with structured item arrays, action triggers, keyboard shortcuts, and nested sub-menus. Navigation components consume theme tokens and follow WAI-ARIA patterns for keyboard accessibility.

### Component Types Covered

| Component       | Schema Type    | Purpose                                            |
| --------------- | -------------- | -------------------------------------------------- |
| Breadcrumb      | `breadcrumb`   | Trail of hierarchical page links                   |
| Dropdown Menu   | `menu`         | Click-triggered dropdown menu                      |
| Context Menu    | `menu`         | Right-click / long-press menu over its children    |
| Menubar         | `menu`         | Persistent horizontal menubar                      |
| Navigation Menu | `menu`         | Mega-menu navigation with descriptions             |
| Pagination      | `pagination`   | Page number navigation with prev/next controls     |
| Toggle          | `toggle`       | Pressable button with on/off state                 |
| Toggle Group    | `toggle-group` | Group of toggles with single or multiple selection |
| Button Group    | `button-group` | Visually joined group of buttons                   |

---

## US-PAGES-NAVIGATION-001: Breadcrumb

**As a** developer,
**I want to** add a breadcrumb trail to a page,
**so that** users can see their location in the page hierarchy and navigate to parent pages.

### Configuration

```yaml
pages:
  - name: product-detail
    path: /products/:id
    components:
      - type: breadcrumb
        separator: /
        breadcrumbItems:
          - label: Home
            href: /
            icon: home
          - label: Products
            href: /products
          - label: Widget Pro
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                  | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-NAVCOMP-BREADCRUMB-001          | `type: 'breadcrumb'` renders a trail of navigation segments                                                                                                                                                                                                                | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-002          | Separator character is displayed between breadcrumb items                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-003          | Breadcrumb items with icon render an SVG icon before the label                                                                                                                                                                                                             | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-004          | A docs article breadcrumb paints its separators in the `muted-foreground` role and its current crumb in the `foreground` role, in both schemes                                                                                                                             | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-REGRESSION-2 | A reader follows a docs breadcrumb painted in the theme roles, in either scheme                                                                                                                                                                                            | [ ]    |
| APP-PAGES-NAVCOMP-BREADCRUMB-005          | `maxItems` keeps the first crumb and the last ones and collapses the crumbs in between behind one ellipsis, still named for a screen reader                                                                                                                                | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-006          | `collapse: menu` turns the ellipsis into a menu of the collapsed crumbs, in trail order, and choosing one navigates there                                                                                                                                                  | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-007          | A `maxItems` below 3 is refused at validation, naming `maxItems` and the minimum                                                                                                                                                                                           | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-REGRESSION-3 | An account manager climbs a six-level contract trail through its collapsed crumbs                                                                                                                                                                                          | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-008          | Names its parts as shadcn/ui does: the trail, its list, each crumb, each link, the current page and each separator name their part, and the current page is no link                                                                                                        | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-009          | In an app whose primary is not neutral, an ancestor crumb is written in the muted foreground, never in the primary, and turns to the foreground on hover                                                                                                                   | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-010          | Below 768 px a trail of more than three crumbs stays on one line: the first crumb, one ellipsis for the crumbs between, and the current page, whose label ends in an ellipsis when it is still too long and keeps its full name readable; a wider screen draws every crumb | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-011          | A trail that declares `collapse: menu` and fits a desktop screen mounts no menu there; on a phone its ellipsis opens a menu of every crumb between the first and the current page, and choosing one navigates there                                                        | ✅     |
| APP-PAGES-NAVCOMP-BREADCRUMB-012          | When `maxItems` already collapses a trail into a menu, the phone's menu also lists the crumbs only a phone hides, while a desktop menu keeps to the crumbs `maxItems` hid                                                                                                  | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Breadcrumb

The trail is drawn with shadcn/ui's anatomy, each part named on `data-slot` (`-008`):

- `breadcrumb` on the `nav` landmark, still named "Breadcrumb" unless the author's `aria-label` says otherwise;
- `breadcrumb-list` on the ordered list, in the muted foreground; from 768 px a long trail wraps onto a second line, and below it keeps one line (`-010`);
- `breadcrumb-item` on each crumb's list item;
- `breadcrumb-link` on each crumb that links somewhere, muted and turning to the foreground on hover;
- `breadcrumb-page` on the current crumb, a `span` in the foreground carrying `aria-current="page"`;
- `breadcrumb-separator` on each separator, a list item of its own with `role="presentation"` and `aria-hidden="true"`.

Two departures from shadcn/ui are kept on purpose. The separator draws the schema's `separator` string, `/` by default, where shadcn/ui draws a chevron icon. And the current crumb does not take shadcn/ui's `role="link"` with `aria-disabled`: a reader of the trail is told the current page is where they are, not a link they cannot follow, and `-001` counts the links on that basis.

### On a phone the trail keeps one line (`-010`)

Reference: shadcn/ui Breadcrumb (its responsive example), and its sidebar blocks, whose header trail hides the middle crumbs below `md`.

A trail that wraps is fine in a page's flow, and wrong in a bar of one line's height, such as an app's sticky header. Below 768 px a trail of more than three crumbs therefore draws the first crumb, one ellipsis standing for the crumbs between (the menu of them when the trail declares `collapse: menu`), and the current page, on one line. A label still too long for the room ends in an ellipsis rather than being cut, and its full name stays readable (its `title`). From 768 px every crumb is drawn, `maxItems` applied. Engine behaviour, no key.

### The phone's menu of hidden crumbs (`-011`, `-012`)

A trail that declares `collapse: menu` asks for every crumb it hides to stay one press away, and a phone hides more of them than a desktop screen does. So the menu lists every crumb the reader's screen hides: below 768 px, every crumb between the first and the current page; from 768 px, only the crumbs `maxItems` hid, as `-006` reads them. One menu serves both widths, its phone-only rows hidden from 768 px.

The menu's code reaches only a reader who uses it. A trail that fits a desktop screen shows no ellipsis there, so the page mounts no menu for it and fetches none of its code (`-011`); the menu is mounted only for a reader whose screen shows its ellipsis, and her first press on it opens it. A trail that declares `collapse: ellipsis`, or no `collapse`, draws a plain ellipsis on a phone, with no menu behind it. Engine behaviour, no key.

### An ancestor crumb is muted, whatever the primary (`-009`)

Reference: shadcn/ui Breadcrumb

shadcn/ui writes an ancestor crumb in the muted foreground and turns it to the foreground under the pointer; only the current page is written in the foreground at rest. A crumb is a link, and a link takes the app's primary as its ink unless something says otherwise, so the breadcrumb says otherwise: an ancestor never reads louder than the page it leads to. `-009` reads the inks against an app with an orange primary.

### A long trail collapses its middle crumbs

Reference: shadcn/ui Breadcrumb

A trail six levels deep crowds a page heading, and the crumbs a reader needs are the first one and the last few. `maxItems` (3 or more: the first crumb, then the last `maxItems − 1`) collapses the middle, and `collapse: ellipsis | menu` (default `ellipsis`) says whether it is a plain ellipsis or a menu listing the crumbs. A `maxItems` of 2 would leave nothing to stand for the collapsed crumbs, so it is refused at validation (`-007`). A trail no longer than `maxItems` is drawn whole.

The regression steps of criteria 005–007 are the last story block of `APP-PAGES-NAVCOMP-BREADCRUMB-REGRESSION` (`APP-PAGES-NAVCOMP-BREADCRUMB-REGRESSION-3`).

A fragment of a page's `components`:

```yaml
- type: breadcrumb
  maxItems: 3
  collapse: menu
  breadcrumbItems:
    - { label: Home, href: / }
    - { label: Clients, href: /clients }
    - { label: Maison Dufour, href: /clients/maison-dufour }
    - { label: Contracts, href: /clients/maison-dufour/contracts }
    - { label: '2026', href: /clients/maison-dufour/contracts/2026 }
    - { label: Maintenance agreement }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `breadcrumbItems`, `separator`
- **Schema**: `src/domain/models/app/pages/components/shared-schemas.ts` → `BreadcrumbItemSchema`
- **E2E Spec**: `specs/pages/navigation/breadcrumb.spec.ts`

---

## US-PAGES-NAVIGATION-002: Dropdown Menu

**As a** developer,
**I want to** add a click-triggered dropdown menu to a page,
**so that** I can present contextual actions via a button click.

### Configuration

```yaml
pages:
  - name: record-actions
    path: /records/:id
    components:
      - type: dropdown-menu
        triggerLabel: Actions
        menuItems:
          - label: Edit
            icon: pencil
            shortcut: Ctrl+E
            action:
              type: navigate
              path: /records/$record.id/edit
          - label: Duplicate
            icon: copy
            shortcut: Ctrl+D
          - separator: true
          - label: Export
            icon: download
            children:
              - label: As CSV
                action:
                  type: toast
                  message: CSV export started
              - label: Show totals
                toggle: checked
          - label: Archive
            icon: archive
          - label: Delete
            icon: trash
            variant: destructive
            action:
              type: crud
              operation: delete
              table: records
          - separator: true
          - label: Show archived
            icon: archive
            toggle: unchecked
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DROPDOWN-MENU-001                | `type: dropdown-menu` renders a menu on trigger click                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DROPDOWN-MENU-002                | Menu items display labels, icons, and keyboard shortcut hints                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DROPDOWN-MENU-003                | Separator items render visual dividers between item groups                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DROPDOWN-MENU-004                | `variant: 'destructive'` styles that menu item with the danger color token                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DROPDOWN-MENU-005                | Authored `props.className` styles the pre-hydration SSR trigger                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DROPDOWN-MENU-006                | A label-trigger dropdown shows a chevron affordance (SSR + hydrated); a context menu, whose trigger is the region its children draw, shows none                                                                                                                                                                            | ✅     |
| APP-PAGES-DROPDOWN-MENU-007                | `popupVariant: 'inverted'` renders a dark popup surface with inverted item/highlight classes                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DROPDOWN-MENU-008                | `openOnHover` opens the dropdown on pointer hover (click still opens/closes; pointer travels into the popup)                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DROPDOWN-MENU-009                | The label-trigger chevron inherits `currentColor` and rotates when the menu is open                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DROPDOWN-MENU-010                | A page whose only interactive component is a dropdown-menu ships the island runtime and not the vanilla one                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DROPDOWN-MENU-011                | A menu item declaring `toggle` renders as a checkbox item announcing its state                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DROPDOWN-MENU-012                | The toggle switch sits to the RIGHT of its label, on the same row                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DROPDOWN-MENU-013                | Pressing a toggle flips its state, keeps the menu open, and writes nothing                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DROPDOWN-MENU-014                | `context-menu` and `menubar` draw the same toggle row                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DROPDOWN-MENU-015                | The mounted trigger is as tall as the default buttons beside it                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DROPDOWN-MENU-016                | A menu item whose action is a toast shows that toast                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DROPDOWN-MENU-017                | A menu item whose action is an automation runs that automation                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DROPDOWN-MENU-018                | A menu item whose action is a fetch sends its request and shows its `onSuccess` toast                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DROPDOWN-MENU-019                | A menu item whose automation `onSuccess` names `navigate` shows its toast and takes the reader there once the start is accepted                                                                                                                                                                                            | ✅     |
| APP-PAGES-DROPDOWN-MENU-OUTCOME-REGRESSION | A bookseller exports the orders from the toolbar menu and lands on the exports page                                                                                                                                                                                                                                        | [ ]    |
| APP-PAGES-DROPDOWN-MENU-020                | A menu item whose automation `onSuccess` sets `close: true` closes the drawer holding its menu; one without it leaves it open                                                                                                                                                                                              | ✅     |
| APP-PAGES-DROPDOWN-MENU-CLOSE-REGRESSION   | A bookseller notifies a customer from the order panel, then reprints the label and the panel closes                                                                                                                                                                                                                        | [ ]    |
| APP-PAGES-DROPDOWN-MENU-021                | A menu item whose `onSuccess` shows a toast and moves to another page shows that toast on the page it lands on                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DROPDOWN-MENU-REGRESSION-3       | A dropdown in an action row looks like the buttons beside it once mounted                                                                                                                                                                                                                                                  | [ ]    |
| APP-PAGES-DROPDOWN-MENU-022                | Rows sharing a `radioGroup` are radio items of one group: the row whose `toggle` is `checked` starts checked, and choosing another moves the check to it                                                                                                                                                                   | ✅     |
| APP-PAGES-DROPDOWN-MENU-023                | A `heading: true` row renders as a group label that is not a menu item, and the keyboard passes over it                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DROPDOWN-MENU-024                | `context-menu` and `menubar` draw the same radio rows and headings                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-DROPDOWN-MENU-RADIO-REGRESSION   | An order clerk switches the row density from the View menu under its heading                                                                                                                                                                                                                                               | [ ]    |
| APP-PAGES-DROPDOWN-MENU-025                | In a `menubar`, ArrowRight moves focus to the next menu's trigger and ArrowLeft back, wrapping; with a menu open, they open the adjacent menu                                                                                                                                                                              | ✅     |
| APP-PAGES-DROPDOWN-MENU-026                | Menu items whose `action` is a `theme` action (`light`, `dark` or `system`) are one radio group checked on the current theme; choosing one switches the page theme and remembers it, and `system` forgets the choice                                                                                                       | ✅     |
| APP-PAGES-DROPDOWN-MENU-027                | A menu item whose action is `openImport` opens the table's import wizard, as the Import button does, and the rows it imports are written to that table                                                                                                                                                                     | ✅     |
| APP-PAGES-DROPDOWN-MENU-028                | A menu item whose action is a `fetch` in `mode: download` saves the file the endpoint answers, under the name the action gives it, as the download button does                                                                                                                                                             | ✅     |
| APP-PAGES-DROPDOWN-MENU-029                | An `openImport` menu item is offered only to a reader the table lets create records, as the Import button is; for anyone else it is not drawn                                                                                                                                                                              | ✅     |
| APP-PAGES-DROPDOWN-MENU-030                | A menu row with `children` is a sub-menu trigger (`aria-haspopup="menu"` and an indicator) in a dropdown menu, a menu bar and a context menu: hovering it or pressing ArrowRight opens its rows, ArrowLeft closes them back onto it, and a row of the sub-menu runs its action; a row without `children` stays a plain row | ✅     |
| APP-PAGES-DROPDOWN-MENU-031                | A row picked after the site was updated under the open page reloads the page once to take the update, and the reloaded page says nothing was done and to choose again; the row is not run, then or later                                                                                                                   | ✅     |
| APP-PAGES-DROPDOWN-MENU-032                | A sub-menu draws every kind of row a menu draws (a heading that is no item, a toggle, a divider, a sign-out row that ends the session), and startup refuses a sub-menu row a menu row would refuse                                                                                                                         | ✅     |
| APP-PAGES-DROPDOWN-MENU-033                | A sign-out row that could not sign out, because the server did not answer or its code could not load after an update, never leaves as if it had: the reader stays signed in and is told so in the page language, on the page or after the update's one reload                                                              | ✅     |
| APP-PAGES-DROPDOWN-MENU-034                | Once a tab has spent its one reload for an update, a row whose code could not load tells the reader in the page language that nothing was done and to reload the page                                                                                                                                                      | ✅     |

### Notes

**The toast follows the reader** (APP-PAGES-DROPDOWN-MENU-021): when a menu item's toast sits beside a move to another page, the page it lands on shows that toast once as it loads, as every page action's success does (DEC-530).

**No style flash on the trigger** (APP-PAGES-DROPDOWN-MENU-005): when a dropdown-menu is styled as a primary call-to-action (e.g. a site-header "Get started" button with `props.className`), the server-rendered placeholder trigger already carries the authored className, so nothing changes when the island hydrates.

**Chevron affordance + inverted popup** (APP-PAGES-DROPDOWN-MENU-006/007, DEC-056): a label trigger (one with a `triggerLabel`) draws the same chevron in the SSR placeholder and in the hydrated island; a `context-menu` and a composed rich trigger draw none. An optional `popupVariant: 'default' | 'inverted'` lets a near-black primary call to action carry a matching dark popup: `'inverted'` inverts the popup surface (dark ground, light text) AND the item and highlighted states, so hover and focus read correctly on black.

**A dropdown-menu needs the island bundle and NOT the vanilla runtime** (APP-PAGES-DROPDOWN-MENU-010). A page has two independent scripts: the island entry, which mounts `menu-island`, and a small runtime carrying form submission, standalone fetch buttons and native-select publishers — nothing a menu uses. A page whose only interactive component is a dropdown menu ships the first and not the second.

**A menu item may be a toggle** (APP-PAGES-DROPDOWN-MENU-011 … 014). A row declaring `toggle: checked` or `toggle: unchecked` is a two-state item rather than an ordinary one, and its switch sits at the **right** of the row.

**One key, not two.** Every other two-state control in the catalogue names its initial state with a boolean — `switch.checked`, `toggle.pressed` — and can do so safely because the component's own `type` already says what kind of control it is. A menu item has no `type`: the item struct IS every kind of row a menu can hold, and which kind is selected by which keys are present. A bare `checked: boolean` would therefore have to do two jobs at once, and `checked: false` would be unreadable — an author who meant "not a toggle" and an author who meant "a toggle that starts off" would write the same line. `toggle: checked` / `toggle: unchecked` says both things in one key whose absence means "an ordinary item", and adds nothing that is inert on every other row.

**The value is an initial condition, not a binding.** It maps to the uncontrolled `defaultChecked`, so the live state lives only in the reader's browser (DEC-150) — nothing reads a record or writes one back, and no request leaves the page when the row is pressed. An item that must persist what it toggles carries an `action` as well, exactly as any other item does.

**Precedence.** `separator: true` wins where a row declares both: the divider draws and the toggle is inert, as a separator already treats `label`, `icon` and `action`. `children` is inert beside a toggle: a submenu trigger and a checkbox item cannot be one row.

**Hover-to-open + chevron** (APP-PAGES-DROPDOWN-MENU-008/009, DEC-058): an optional `openOnHover: boolean` opens the dropdown trigger on pointer hover IN ADDITION to click (click always still opens/closes); the pointer can travel from the trigger into the open popup without it closing. The chevron inherits `currentColor` from the trigger text (it reads correctly on a near-black button) and flips when the menu is open — in BOTH the hydrated island and the SSR placeholder.

### On the shadcn/ui anatomy

Reference: shadcn/ui Dropdown Menu, Context Menu, Menubar

The three menus are drawn with shadcn/ui's anatomy, each part carrying shadcn's `data-slot` name:

- **Dropdown menu**: `dropdown-menu-trigger`, `dropdown-menu-content`, `dropdown-menu-item`, `dropdown-menu-checkbox-item` (the toggle row, which keeps its switch, `-011` to `-013`), `dropdown-menu-separator` and `dropdown-menu-shortcut`.
- **Context menu**: the same parts under the `context-menu-` prefix.
- **Menubar**: `menubar` (the bar), `menubar-trigger`, `menubar-content`, `menubar-item`, `menubar-checkbox-item` and `menubar-separator`.

The menu panel draws a faint ring and a shadow instead of a border. A row is highlighted in the accent colour when the pointer or the keyboard reaches it; a destructive row (`-004`) is drawn in the destructive colour, with a faint destructive ground when highlighted. A separator (`-003`) is a one-pixel rule in the border colour. The menubar keeps its border around the bar, and its trigger takes a muted ground on hover and while its menu is open. `popupVariant: inverted` (`-007`) is a Sovrium addition.

### Radio rows and group headings

Reference: shadcn/ui Dropdown Menu

A menu holds two more row kinds: a radio item, one of a set where exactly one is chosen (a row density, a sort order), and a label that heads a group without being a row. `radioGroup: <name>` makes a row a radio item of that group (its `toggle` names its initial state, as it does for a checkbox row), and `heading: true` renders the row as a non-interactive group label. `separator` wins over both, as it does over `toggle`. The schema is shared by `dropdown-menu`, `context-menu` and `menubar`; `-024` holds the two that render rows through their own paths, as `-014` does for the toggle row.

The regression steps of criteria 022–024 are the last story block of `APP-PAGES-DROPDOWN-MENU-REGRESSION` (`APP-PAGES-DROPDOWN-MENU-RADIO-REGRESSION`). Choosing a radio row keeps the menu open, as a toggle row does, so the new check is read in the open menu.

A fragment of a page's `components`:

```yaml
- type: dropdown-menu
  triggerLabel: View
  menuItems:
    - { label: Row density, heading: true }
    - { label: Compact, radioGroup: density }
    - { label: Comfortable, radioGroup: density, toggle: checked }
    - { label: Spacious, radioGroup: density }
    - { separator: true }
    - { label: Export as CSV, icon: download }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `menuItems`, `trigger`
- **Schema**: `src/domain/models/app/pages/components/shared-schemas.ts` → `MenuItemSchema`
- **Schema**: `src/domain/models/app/pages/components/component-types/navigation/dropdown-menu.ts` → `triggerLabel`, `popupVariant`, `openOnHover` (DEC-058)
- **E2E Spec**: `specs/pages/navigation/dropdown-menu.spec.ts`
- **Island**: `src/presentation/islands/overlays/menu-island.tsx` (shared by `dropdown-menu` + `context-menu`; chevron shown only in label-trigger mode; threads `popupVariant` to `Menu.Popup` + `computeMenuItemClasses`; threads `openOnHover` to `Menu.Trigger` and adds `group` for the chevron rotation — DEC-058)
- **Shared chevron**: `src/presentation/design/nav-menu-parts.tsx` (`NavChevronDown` — inherits `currentColor` + `group-data-[popup-open]:rotate-180`; DEC-058)
- **SSR placeholder**: `src/presentation/render/registry/island-overlay-components.tsx` (`'dropdown-menu'` entry) + `island-overlay-props-builders.ts` (`buildDropdownMenuProps` threads `popupVariant` + `openOnHover`)

**A menu item may set the colour theme** (APP-PAGES-DROPDOWN-MENU-026). An account menu is where an app puts "Theme". An item whose `action` is `{ type: theme, value: dark }` (or `light`, or `system`) switches the page theme and stores the choice where the `theme-toggle` stores it; `system` forgets the choice and follows the device. A run of such items is drawn as one radio group whose checked row is the reader's current choice, read when the menu opens. The action is accepted on menu items only, because only a menu draws the current choice beside it.

**A menu item runs what a page button runs** (APP-PAGES-DROPDOWN-MENU-027 … -029). A page header keeps its secondary actions in one « More »: Import a file and Download a copy beside the one primary action. An item whose action is `openImport` opens the import wizard of the table it names, as the Import button does, and is offered only to a reader that table lets create records, as the button is drawn only for that reader. An item whose action is a `fetch` in `mode: download` saves the file under its `filename`, as the download button does.

---

## US-PAGES-NAVIGATION-003: Pagination Standalone

**As a** developer,
**I want to** add pagination controls to a page,
**so that** users can navigate between pages of content.

### Configuration

```yaml
pages:
  - name: blog-list
    path: /blog
    components:
      - type: pagination
        props:
          id: blog-pagination
          aria-label: Blog pagination
        totalPages: 12
        currentPage: 1
        siblingCount: 1
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                              | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-PAGINATION-001          | `type: 'pagination'` renders page number buttons with prev/next controls                                                                               | ✅     |
| APP-PAGES-PAGINATION-002          | `currentPage` highlights the active page number                                                                                                        | ✅     |
| APP-PAGES-PAGINATION-003          | `siblingCount` controls how many adjacent page numbers are shown                                                                                       | ✅     |
| APP-PAGES-PAGINATION-004          | `paginationVariant: simple` draws only the previous and next controls, with no page numbers                                                            | ✅     |
| APP-PAGES-PAGINATION-005          | `paginationVariant: icons` draws previous and next as icon-only controls that keep their accessible names                                              | ✅     |
| APP-PAGES-PAGINATION-006          | `previousLabel` and `nextLabel` name the two controls in the words the author chose                                                                    | ✅     |
| APP-PAGES-PAGINATION-REGRESSION-2 | An editor pages the article index simply, then with icons                                                                                              | ✅     |
| APP-PAGES-PAGINATION-007          | Names its parts as shadcn/ui does: the pager, its list, each item, each control and each gap name their part, and the current page states it is active | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Pagination

The pager is drawn with shadcn/ui's anatomy, each part named on `data-slot` (`-007`):

- `pagination` on the `nav` landmark named "Pagination", its row centred;
- `pagination-content` on the list, and `pagination-item` on each of its items;
- `pagination-link` on every control: the page numbers and the Previous and Next controls alike;
- `pagination-ellipsis` on each gap marker, hidden from assistive technology.

The current page keeps `aria-current="page"` and also states `data-active`; it is drawn as an outline button, the other page numbers as ghost buttons, each a square the size of an icon button. Previous and Next carry a chevron beside their label; below the `sm` breakpoint the label is no longer painted and the control keeps its accessible name, "Previous" or "Next". Both are disabled at the boundaries, Previous on the first page and Next on the last.

Two departures from shadcn/ui are kept on purpose. The controls are buttons, not links: the schema gives a page number no address, and `-001` to `-003` read them by the `button` role. And the gap marker shows `...` where shadcn/ui draws a dots icon, which `-003` reads.

### Pagination variants and labels

Reference: shadcn/ui Pagination

`paginationVariant: default | simple | icons` (default `default`, the numbered row of 001–003) and `previousLabel` / `nextLabel` set how the pager reads. `simple` keeps only the two controls, for a feed where a page number means nothing; `icons` draws them as icon-only controls whose accessible names stay "Previous" and "Next", or the authored labels.

The regression steps of criteria 004–006 are the last story block of `APP-PAGES-PAGINATION-REGRESSION` (`APP-PAGES-PAGINATION-REGRESSION-2`). An icon-only control is read as a square control rather than by its text, since a screen-reader-only name is still part of the element's text.

A fragment of a page's `components`:

```yaml
- type: pagination
  totalPages: 12
  currentPage: 3
  paginationVariant: simple
  previousLabel: Newer articles
  nextLabel: Older articles
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `totalPages`, `currentPage`, `siblingCount`
- **E2E Spec**: `specs/pages/navigation/pagination-standalone.spec.ts`

---

## US-PAGES-NAVIGATION-006: Button Group

**As a** developer,
**I want to** add a button group to a page,
**so that** I can display related buttons as a visually joined unit.

### Configuration

```yaml
pages:
  - name: actions-bar
    path: /records
    components:
      - type: button-group
        props:
          className: inline-flex
        children:
          - type: button
            content: Save
            variant: default
          - type: button
            content: Save & Continue
            variant: outline
          - type: button
            content: Discard
            variant: ghost
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                           | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-BUTTON-GROUP-001          | `type: 'button-group'` renders children buttons as a joined visual unit                                                                             | ✅     |
| APP-PAGES-BUTTON-GROUP-002          | Grouped buttons render with joined borders: the measured gap between two adjacent buttons is at most 1px, so no double border appears               | ✅     |
| APP-PAGES-BUTTON-GROUP-003          | The button group container carries `role="group"` with an accessible name, and its child buttons are reachable through that group for accessibility | ✅     |
| APP-PAGES-BUTTON-GROUP-004          | `orientation: vertical` stacks the grouped buttons in one joined column, and the group names its orientation                                        | ✅     |
| APP-PAGES-BUTTON-GROUP-005          | A `separator`, a `text` addon and a nested `button-group` compose a group from its children, drawn in the order written                             | ✅     |
| APP-PAGES-BUTTON-GROUP-REGRESSION-2 | An editor toolbar carries a vertical zoom control and a composed page navigation group                                                              | ✅     |

### Orientation and composed groups

Reference: shadcn/ui Button Group

A button group stacks vertically as well as horizontally, and is composed from its children: a separator between two halves, a text addon ("Page 4 of 9"), another button group nested inside. `orientation: horizontal | vertical` (default `horizontal`) sets the direction, and a `separator`, a `text` and a nested `button-group` placed in `children` are drawn inside the group, in order.

The regression steps of criteria 004–005 are the last story block of `APP-PAGES-BUTTON-GROUP-REGRESSION` (`APP-PAGES-BUTTON-GROUP-REGRESSION-2`).

A fragment of a page's `components`:

```yaml
- type: button-group
  orientation: vertical
  props: { label: Zoom }
  children:
    - { type: button, variant: outline, label: Zoom in }
    - { type: button, variant: outline, label: Reset zoom }
    - { type: button, variant: outline, label: Zoom out }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `children`
- **E2E Spec**: `specs/pages/navigation/button-group.spec.ts`

---

## Regression Tests

| Spec ID                        | Workflow                                      | Status |
| ------------------------------ | --------------------------------------------- | ------ |
| `APP-PAGES-NAVCOMP-REGRESSION` | All navigation components render and function | `[ ]`  |

---

## Coverage Summary

| User Story              | Title         | Spec Count             | Status   |
| ----------------------- | ------------- | ---------------------- | -------- |
| US-PAGES-NAVIGATION-001 | Breadcrumb    | 12                     | Complete |
| US-PAGES-NAVIGATION-002 | Dropdown Menu | 34                     | Complete |
| US-PAGES-NAVIGATION-003 | Pagination    | 7                      | Complete |
| US-PAGES-NAVIGATION-006 | Button Group  | 5                      | Complete |
| **Total**               |               | **58 + 9 regressions** |          |
