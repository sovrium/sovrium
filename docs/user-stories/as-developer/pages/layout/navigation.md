# Navigation

> **Feature Area**: Pages - Navigation & Links
> **Schema**: `src/domain/models/app/pages/components/` (navigation component type)
> **E2E Specs**: Navigation is tested via page components specs

---

## Overview

Sovrium supports navigation through component-based definitions. Navigation menus, call-to-action buttons, and links are defined as page components using the component system. This approach provides full flexibility — navigation is composed from reusable components just like any other page content.

---

## Comprehensive Navigation Component Reference

The following YAML demonstrates all navigation component types available in Sovrium's page system, including breadcrumbs, pagination, menus, context menus, menubars, and a badge-based notification indicator:

```yaml
pages:
  - name: navigation-showcase
    path: /nav-showcase
    components:
      - type: breadcrumb
        props:
          aria-label: Page breadcrumb
          className: mb-4
        breadcrumbItems:
          - label: Home
            href: /
          - label: Products
            href: /products
          - label: Widget Pro
            href: /products/widget-pro

      - type: navigation-menu
        props:
          aria-label: Main site navigation
          className: border-b
          orientation: horizontal
        navItems:
          - label: Dashboard
            href: /dashboard
            icon: layout-dashboard
          - label: Products
            href: /products
            icon: package
            children:
              - label: All Products
                href: /products
              - label: Categories
                href: /products/categories
              - label: Inventory
                href: /products/inventory
                # A child nav item may carry a badge pill (recursive NavItem)
                badge:
                  text: Low stock
                  variant: destructive
          - label: Customers
            href: /customers
            icon: users
          - label: Analytics
            href: /analytics
            icon: bar-chart-2
            # A top-level nav item may carry a badge pill next to its label
            badge:
              text: New
              variant: secondary

      - type: menubar
        props:
          className: border rounded px-2
        menus:
          - label: File
            items:
              - label: New
                shortcut: Ctrl+N
                icon: file-plus
              - label: Open
                shortcut: Ctrl+O
                icon: folder-open
              - separator: true
              - label: Save
                shortcut: Ctrl+S
                icon: save
              - label: Export
                icon: download
          - label: Edit
            items:
              - label: Undo
                shortcut: Ctrl+Z
              - label: Redo
                shortcut: Ctrl+Y
              - separator: true
              - label: Cut
                shortcut: Ctrl+X
              - label: Copy
                shortcut: Ctrl+C
              - label: Paste
                shortcut: Ctrl+V
          - label: View
            items:
              - label: Zoom In
                shortcut: Ctrl++
              - label: Zoom Out
                shortcut: Ctrl+-
              - label: Full Screen
                shortcut: F11

      - type: dropdown-menu
        props:
          id: user-menu
          className: ml-auto
        triggerLabel: John Doe
        menuItems:
          - label: Profile
            icon: user
            action: { type: navigate, path: /profile }
          - label: Settings
            icon: settings
            action: { type: navigate, path: /settings }
          - separator: true
          - label: Sign Out
            icon: log-out
            action:
              type: auth
              method: logout

      - type: context-menu
        props:
          id: table-context
        # The region the menu is attached to: a right click (or a long press)
        # over it opens the menu at the pointer.
        children:
          - type: card
            children:
              - { type: text, content: 'Order ORD-2041 — right-click for actions' }
        menuItems:
          - label: Edit Record
            icon: edit
            shortcut: Enter
          - label: Duplicate
            icon: copy
            shortcut: Ctrl+D
          - separator: true
          - label: Delete
            icon: trash
            shortcut: Del
            variant: destructive

      - type: pagination
        props:
          aria-label: Table pagination
          className: mt-6
        totalPages: 12
        currentPage: 3
        siblingCount: 1

      - type: link
        props:
          id: notifications
          href: /notifications
          aria-label: Notifications
          className: relative
        children:
          - type: badge
            content: '5'
            badgeVariant: destructive
```

---

## US-PAGES-LAYOUT-NAVIGATION: Page Navigation, Call-to-Action Sections, and Navigation Links

**As a** developer,
**I want to** configure navigation menus, call-to-action sections, and navigation links for my pages,
**so that** users can easily navigate between sections of my application and are guided towards key actions.

### Configuration

Navigation menus (`type: navigation-menu` / `type: link`):

```yaml
pages:
  - id: home
    name: home
    path: /
    components:
      - type: container
        element: nav
        props:
          id: main-nav
        children:
          - type: link
            props:
              href: /
              className: nav-link
            content: Home
          - type: link
            props:
              href: /features
              className: nav-link
            content: Features
          - type: link
            props:
              href: /pricing
              className: nav-link
            content: Pricing
      - type: container
        element: section
        props:
          id: hero
        children:
          - { type: text, element: h1, content: Welcome }
```

Call-to-action sections (composed from standard `container` / `text` / `button` / `link` components):

```yaml
pages:
  - id: home
    name: home
    path: /
    components:
      - type: container
        element: section
        props:
          id: cta
          className: text-center py-16
        children:
          - type: text
            element: h2
            content: Get Started Today
          - type: text
            content: Join thousands of users building amazing apps
          - type: button
            props:
              className: bg-primary text-white px-6 py-3
            content: Sign Up Free
          - type: link
            props:
              href: /features
              className: border px-6 py-3
            content: Learn More
```

Navigation links with internal/external behaviors and component template references:

```yaml
components:
  - name: main-nav
    type: container
    element: nav
    props:
      className: flex items-center gap-8
    children:
      - type: link
        props:
          href: /docs
        content: $documentation
      - type: link
        props:
          href: https://github.com/sovrium
          target: _blank
          rel: noopener noreferrer
        content: GitHub
      - type: button
        props:
          className: bg-primary text-white px-4 py-2 rounded
        content: $ctaText

pages:
  - id: home
    name: home
    path: /
    components:
      - component: main-nav
```

Interactive site header defined once as a component template (mega-menu `navigation-menu` + `dropdown-menu` CTA, referenced by every page):

```yaml
components:
  - name: site-header
    type: container
    element: header
    children:
      - type: navigation-menu
        props:
          aria-label: Main
        navItems:
          - label: Services
            children:
              - label: Managed Hosting
                href: /services/hosting
                description: We run Sovrium for you
          - label: Pricing
            href: /pricing
      - type: dropdown-menu
        triggerLabel: Get started
        props:
          id: header-cta
        menuItems:
          - label: Start free trial
            action:
              type: navigate
              path: /signup

pages:
  - id: home
    name: home
    path: /
    components:
      - component: site-header
      - type: text
        element: h1
        content: Welcome
```

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                                                                                          | Status |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-NAV-001 | Navigation section renders child link components and navigates between pages                                                                                                                                                                       | ✅     |
| APP-PAGES-NAV-002 | CTA section renders heading, paragraph, and action buttons                                                                                                                                                                                         | ✅     |
| APP-PAGES-NAV-003 | Link/anchor components support internal and external navigation, and component template references                                                                                                                                                 | ✅     |
| APP-PAGES-NAV-004 | Interactive components hosted in a referenced component template hydrate and function                                                                                                                                                              | ✅     |
| APP-PAGES-NAV-005 | `navigation-menu` embedded in an authored `nav` produces a single navigation landmark                                                                                                                                                              | ✅     |
| APP-PAGES-NAV-006 | `NavItem.badge` renders a pill next to the label in BOTH the SSR placeholder and the hydrated island                                                                                                                                               | ✅     |
| APP-PAGES-NAV-007 | `navigation-menu` SSR trigger for an item WITH children matches the hydrated trigger chrome + chevron (no reflow on hydration)                                                                                                                     | ✅     |
| APP-PAGES-NAV-008 | A dropdown menu and a navigation panel paint above a `sticky z-40` header instead of being clipped                                                                                                                                                 | ✅     |
| APP-PAGES-NAV-009 | `navigation-menu` `openOnHover` opens a mega-menu trigger on pointer hover (click still opens/closes; pointer travels into the panel)                                                                                                              | ✅     |
| APP-PAGES-NAV-010 | A mega-menu child threads its `target`/`rel` onto the hydrated anchor                                                                                                                                                                              | ✅     |
| APP-PAGES-NAV-011 | Authored `triggerClassName` styles BOTH the SSR placeholder and the hydrated trigger with an identical class list (no reflow)                                                                                                                      | ✅     |
| APP-PAGES-NAV-012 | The mega-menu chevron inherits `currentColor` and rotates when the menu is open                                                                                                                                                                    | ✅     |
| APP-PAGES-NAV-013 | The mega-menu names its parts as shadcn/ui does: its root, each trigger, each plain link and the open panel of links name their part                                                                                                               | ✅     |
| APP-PAGES-NAV-014 | On a phone, the bottom bar is fixed to the foot of the screen with each section an icon over its label, the current one marked, and the page never hidden under it                                                                                 | ✅     |
| APP-PAGES-NAV-015 | On a desktop, the same page shows no bottom bar                                                                                                                                                                                                    | ✅     |
| APP-PAGES-NAV-016 | Every tab of the bottom bar is a named link inside a named navigation landmark, reached in order with the keyboard                                                                                                                                 | ✅     |
| APP-PAGES-NAV-017 | A bottom bar with a sixth item, or an item holding a sub-menu, is refused at boot                                                                                                                                                                  | ✅     |
| APP-PAGES-NAV-018 | Without scripts, a navigation menu trigger is enabled and the links of its panel are in the served page, so a reader and a search engine reach them, and once hydrated the trigger opens and closes from the keyboard                              | ✅     |
| APP-PAGES-NAV-019 | A navigation menu whose sub-menu holds a third level validates and boots with a notice naming where that level sits and saying the menu holds two levels; a menu of two levels draws no notice                                                     | ✅     |
| APP-PAGES-NAV-020 | The header navigation menu marks the link whose `href` is the page being read with `aria-current="page"`, and no other, in the served page and once hydrated; a link in an item's panel whose `href` is the page being read is marked the same way | ✅     |

### Notes

Navigation is built using section components (`type: navigation-menu`, `type: link`, `type: button`, etc.) rather than a dedicated layout configuration. This allows mixing navigation with any other section content and leveraging the component system modules relevant to each type (e.g., responsive overrides and i18n for navigation containers, action and interaction modules for links and buttons). CTA sections are composed from standard components — no special CTA component type is needed. External links use `link` with `target: _blank`. Reusable navigation is achieved through the component template system (`components` array + `component` reference in pages).

**Shared templates as first-class hosts for interactive components** (APP-PAGES-NAV-004/005): a site header is defined ONCE as an `app.components` template and referenced from every page — and it hosts interactive islands (a mega-menu `navigation-menu`, a `dropdown-menu` CTA). The island detection descends into component references, so a page whose only islands live inside the referenced template still ships the island runtime. Separately, embedding a `navigation-menu` inside an authored `<nav>` container does not create nested navigation landmarks — assistive technology sees exactly one navigation landmark for the header (the spec locks the landmark count and menu behavior, not the tag).

**Navbar dropdowns** (APP-PAGES-NAV-006/007/008, DEC-056). (1) A navigation item may carry an optional `badge` (`{ text, variant? }` reusing the shared badge variant tones) — a small pill rendered next to its label, in BOTH the SSR placeholder and the hydrated island; `NavItemSchema.children` is recursive so child badges are documented in the generated JSON Schema (`$defs/NavItem`). (2) The SSR placeholder of a parent item (one WITH children) matches the hydrated trigger, chrome and chevron included, so hydration moves nothing (the pattern DROPDOWN-MENU-005 applies to the dropdown-menu). (3) The popup paints above a `sticky z-40` header: Base UI's `Menu.Positioner` carries the z-index, since one on the popup alone does not lift it.

**Hover, links and trigger style** (APP-PAGES-NAV-009/010/011/012, DEC-058). (1) An optional `openOnHover: boolean` on the `navigation-menu` opens a mega-menu trigger on pointer hover IN ADDITION to click (click always still opens/closes); the pointer can travel from the trigger into the open panel without it closing. (2) A mega-menu child's `target`/`rel` reach the hydrated anchor, so an external child link opens in a new tab with `rel` hardening. (3) An optional `triggerClassName: string` on the `navigation-menu` OVERRIDES the default trigger recipe on BOTH the SSR placeholder AND the hydrated trigger, with an identical class list, so the parity of NAV-007 holds. (4) The chevron inherits `currentColor` from the trigger text (it reads correctly on a dark or inverted trigger) and flips when the menu is open — in BOTH islands and both SSR placeholders.

Configuration for these options:

```yaml
components:
  - name: site-header
    type: container
    element: header
    children:
      - type: navigation-menu
        # Open a mega-menu trigger on pointer hover (click still opens/closes)
        openOnHover: true
        # Override the default trigger recipe on BOTH the SSR placeholder and the
        # hydrated island (identical class list → no hydration reflow)
        triggerClassName: inline-flex items-center gap-2 rounded-full px-4 py-2 text-base font-semibold
        navItems:
          - label: Resources
            children:
              - label: GitHub
                href: https://github.com/sovrium
                description: Star us on GitHub
                # target/rel reach the hydrated mega-menu anchor
                target: _blank
                rel: noopener noreferrer
```

### On the shadcn/ui anatomy

Reference: shadcn/ui Navigation Menu

The mega-menu form of `navigation-menu` is shadcn/ui's Navigation Menu, built on Base UI's `NavigationMenu`, and each part is named on `data-slot` (`-013`):

- `navigation-menu` on its root, `navigation-menu-list` on the row of entries and `navigation-menu-item` on each entry;
- `navigation-menu-trigger` on each top-level entry that opens a panel, drawn as base-nova's trigger: rounded, on a muted ground under the pointer and while its panel is open;
- `navigation-menu-link` on each top-level entry that is a plain link, and on each link inside a panel;
- `navigation-menu-content` on the open panel, drawn inside one popup that paints the `popover` ground with a faint ring and no border (`navigation-menu-viewport` if the panels share a viewport).

### The role contract: a disclosure of links, not a menu

A site's navigation is links a reader follows, not commands a reader runs, so the navigation menu follows the disclosure pattern rather than the menu pattern. An entry with children is a `button` carrying `aria-expanded`: `false` at rest, `true` while its panel is open. The open panel holds plain links (`role="link"`), each with its label, its optional badge and description, and its `target` and `rel`. No part of a navigation menu carries the `menu` or `menuitem` role. Tab moves from an open trigger into its panel's links, and Escape closes the panel and collapses the trigger (`-005`).

That is the one difference from a `dropdown-menu`, which stays a menu: a "Get started" call to action beside the navigation opens a `menu` whose rows are `menuitem`s.

The root is no landmark of its own — it renders a `div`, where shadcn/ui's root is a `nav` — so a `navigation-menu` inside an authored `nav` leaves one navigation landmark (`-005`). The chevron turns while the trigger is open (`data-popup-open`, `-012`).

### A bottom tab bar on phones (APP-PAGES-NAV-014 to -017)

On a phone the main sections belong in a fixed bar at the foot of the screen. `layout: bottom-bar` draws the navigation menu that way: fixed above the safe-area inset, each item an icon over its label, the current one marked `aria-current="page"`, and the page's bottom padding reserved so nothing sits under it. When it shows is said by the per-breakpoint `responsive` key every component takes.

```yaml
- type: navigation-menu
  layout: bottom-bar
  responsive: { md: { visible: false } } # phones only
  props: { aria-label: Sections }
  navItems:
    - { label: Home, href: /, icon: house }
    - { label: Inbox, href: /inbox, icon: inbox }
    - { label: Search, href: /search, icon: search }
    - { label: Profile, href: /me, icon: user }
```

A bottom bar holds at most five items and no sub-menus: a sixth tab no longer fits a phone's width, and a sub-menu has nowhere to open above a bar at the foot of the screen. Both are refused when the config is read. The bar is a navigation landmark named by its `aria-label`, and each tab is a link reached in order with the keyboard.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/` (ComponentTypeSchema includes `navigation-menu`, `link`, `container`, `text`, `button`)
- **navigation-menu schema**: `src/domain/models/app/pages/components/component-types/navigation/navigation-menu.ts` (`navigationMenuFields`, with the optional `openOnHover` and `triggerClassName`; DEC-058)
- **NavItem schema**: `src/domain/models/app/pages/components/shared-schemas.ts` (`NavItemSchema` — recursive with an optional `badge: { text, variant? }` and `target`/`rel` on each item; child badges surface in the generated JSON Schema via `$defs/NavItem`)
- **Component templates**: `src/domain/models/app/components/component.ts` (reusable component definitions referenced via `component` key in pages)
- **Badge recipe**: `computeBadgeClasses` (`src/presentation/design/feedback-default-classes.ts`) — the pill tone recipe reused for `NavItem.badge`; `nav-menu-island.tsx` consumes it through `NavItemBadge` (`nav-menu-parts.tsx`)
- **Island**: `src/presentation/islands/overlays/nav-menu-island.tsx` (threads `openOnHover` → each `Menu.Trigger`; threads `triggerClassName` → the trigger + `<a>` leaf; threads child `target`/`rel` → `Menu.LinkItem` + plain-link branch; adds `group` to the trigger for the chevron rotation) — DEC-058
- **Shared chevron**: `src/presentation/design/nav-menu-parts.tsx` (`NavChevronDown` — inherits `currentColor` + `group-data-[popup-open]:rotate-180`; DEC-058)
- **SSR placeholder**: `src/presentation/render/registry/island-form-components.tsx` (`renderSsrNavItem` — reads `triggerClassName` for trigger parity, threads child `target`/`rel`, matches the chevron polish)

---

## Coverage Summary

| User Story              | Title            | Status                                                 |
| ----------------------- | ---------------- | ------------------------------------------------------ |
| Story: US-PAGES-NAV-001 | Page Navigation  | Documented (section-based approach)                    |
| Story: US-PAGES-NAV-002 | Call-to-Action   | Documented (composable from standard components)       |
| Story: US-PAGES-NAV-003 | Navigation Links | Documented (link type + component template references) |
