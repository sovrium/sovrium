# Navigation Components

> A site menu with panels of links, a phone tab bar fixed to the bottom of the screen, and page numbers for a list or table.

Use when the person asks: "add a menu at the top of the site", "group our products under one menu item", "add a tab bar at the bottom on phones", "add page numbers under the articles".

## Operation

No operation ships for this yet: edit the config below.

## Config

Each `navItems` entry takes `label`, `href`, `description` (a second line in the panel), `icon`, `target`, `rel` and `children`. Reference: shadcn/ui Navigation Menu. Reference: shadcn/ui Pagination.

```yaml
pages:
  - name: articles
    path: /articles
    components:
      - type: navigation-menu
        openOnHover: true # also opens a panel on hover
        navItems:
          - { label: Home, href: / }
          - label: Products
            children: [{ label: Catalog, href: /catalog, description: 'Browse everything' }]
      - type: navigation-menu
        layout: bottom-bar # a phone's tab bar, fixed to the bottom of the screen
        responsive: { md: { visible: false } } # phones only
        props: { aria-label: Sections }
        navItems:
          - { label: Inbox, href: /inbox, icon: inbox }
          - { label: Tasks, href: /tasks, icon: check-square }
      - type: pagination
        totalPages: 12
        currentPage: 4
        paginationVariant: simple # Previous and Next only; icons for icon buttons
        previousLabel: Newer articles
        nextLabel: Older articles
```

<!-- sovrium:options type:navigation-menu depth=3 -->

<!-- sovrium:options type:pagination -->

## Constraints on `navigation-menu`

- The links work before scripts load, so search engines reach them.
- The link to the page being read, in the bar or in a panel, is marked as current for screen readers.
- A menu holds two levels. A child's own `children` are not drawn; `sovrium validate` and startup print a warning naming them.
- Refused at startup: a `bottom-bar` with more than five items, or with `children`.
- Breadcrumbs, dropdown menus, the command box and the notification bell have their own pages: **Breadcrumbs**, **Dropdown, Context and Bar Menus**, **Command Box Quick Actions**, **The Notification Bell**.

## Constraints on `pagination`

- `totalPages` and `currentPage` say where the reader is, and `siblingCount` how many numbers show around the current one.
- `paginationVariant: simple` draws Previous and Next only; `icons` draws icon buttons.

## Prove it live

Open `/articles`: the Products item opens a panel holding Catalog and its description, and the page numbers mark page 4 as current. Narrow the window under 768 px: the tab bar shows at the bottom.
