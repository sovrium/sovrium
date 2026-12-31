# App Shell Layout Pattern

> **Feature Area**: Pages - App Shell Composition
> **Schema**: Uses `container` type with semantic `tag`/`variant` props, plus `navigation` type
> **E2E Specs**: `specs/pages/layout/`

---

## Overview

Sovrium pages support composing full application shell layouts from declarative component trees. An app shell typically consists of a fixed sidebar with navigation, a top header bar, and a main content area that fills the remaining viewport. Each structural component is configured with standard props and children, enabling developers to build dashboard-style interfaces without custom code.

### Component Types Covered

| Component  | Schema Type                        | Purpose                                          |
| ---------- | ---------------------------------- | ------------------------------------------------ |
| Sidebar    | `sidebar`                          | Fixed-width panel anchored to the left or right  |
| Navigation | `navigation-menu`                  | Vertical or horizontal navigation menu           |
| Header     | `container` with `element: header` | Top bar with title, breadcrumbs, or user actions |
| Main       | `container` with `tag: main`       | Primary content area filling remaining space     |
| Footer     | `container` with `tag: footer`     | Bottom bar with metadata or links                |
| Nav        | `container` with `tag: nav`        | Semantic navigation wrapper for nav items        |

---

## Comprehensive Layout Component Reference

The following YAML demonstrates all layout component types available in Sovrium's page system, including grid, flex, container variants, card structures, semantic HTML wrappers, and specialized layout patterns:

```yaml
pages:
  - name: layout-showcase
    path: /layout-showcase
    components:
      - type: sidebar
        props:
          className: w-64 bg-gray-900 text-white min-h-screen
        children:
          - type: container
            element: nav
            props:
              aria-label: Sidebar navigation
              className: p-4
            children:
              - type: text
                element: h3
                content: App Menu

      - type: flex
        props:
          className: flex-1 flex-col
        children:
          - type: container
            element: header
            props:
              className: h-16 border-b flex items-center px-6
            children:
              - type: text
                element: h1
                content: Dashboard

          - type: container
            element: main
            props:
              className: flex-1 p-6
            children:
              - type: container
                element: section
                props:
                  className: mb-8
                children:
                  - { type: text, element: h1, content: Welcome Back }
                  - { type: text, element: p, content: Your workspace at a glance }

              - type: grid
                props:
                  className: grid-cols-3 gap-6 mb-8
                children:
                  - type: card
                    props:
                      className: shadow-sm
                    children:
                      - type: container
                        children:
                          - type: text
                            element: h4
                            content: Revenue
                      - type: container
                        children:
                          - type: text
                            element: span
                            content: $42,500
                      - type: container
                        children:
                          - type: text
                            element: span
                            content: +12% from last month

                  - type: card
                    props:
                      className: shadow-sm
                    children:
                      - type: container
                        children:
                          - type: text
                            element: h4
                            content: Users
                      - type: container
                        children:
                          - type: text
                            element: span
                            content: '1,234'
                      - type: container
                        children:
                          - type: text
                            element: span
                            content: +5% this week

                  - type: card
                    props:
                      className: shadow-sm
                    children:
                      - type: container
                        children:
                          - type: text
                            element: h4
                            content: Active Projects
                      - type: container
                        children:
                          - type: text
                            element: span
                            content: '18'

              - type: grid
                props:
                  className: gap-6 mb-8
                  columns: 1
                  responsive:
                    md: 2
                    lg: 3
                children:
                  - type: container
                    props:
                      className: p-4 border rounded
                    children:
                      - type: text
                        element: h3
                        content: Recent Activity

                  - type: container
                    props:
                      className: p-4 border rounded
                    children:
                      - type: text
                        element: h3
                        content: Notifications

                  - type: container
                    props:
                      className: p-4 border rounded
                    children:
                      - type: text
                        element: h3
                        content: Quick Actions

              - type: flex
                props:
                  className: gap-6
                children:
                  - type: container
                    element: article
                    props:
                      className: flex-1 p-4 border rounded
                    children:
                      - type: text
                        element: h2
                        content: Main Content Area
                      - type: text
                        content: This article section holds the primary content.
                      - type: container
                        props:
                          className: mt-4
                        children:
                          - type: text
                            content: Nested block goes here

                  - type: container
                    element: aside
                    props:
                      className: w-80 shrink-0 p-4 bg-gray-50 rounded
                    children:
                      - type: text
                        element: h3
                        content: Sidebar Info
                      - type: container
                        props:
                          className: mt-2 space-y-2
                        children:
                          - type: text
                            content: Additional context displayed in the aside panel.

              - type: dialog
                hydrate: false
                props:
                  id: settings-modal
                  className: max-w-lg
                children:
                  - type: text
                    element: h2
                    content: Application Settings
                  - type: text
                    content: Configure your workspace preferences here.

          - type: container
            element: footer
            props:
              className: h-12 border-t flex items-center px-6 text-sm text-gray-500
            children:
              - type: text
                element: span
                content: Sovrium Platform v0.1.0
```

---

## US-PAGES-LAYOUT-APP-SHELL-PATTERN-001: Basic App Shell

**As a** developer,
**I want to** compose a sidebar, header, and main content area on a single page,
**so that** I can build a dashboard-style application layout from configuration alone.

### Configuration

```yaml
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: sidebar
        props:
          className: w-64 bg-gray-900 text-white
        children:
          - type: text
            element: h3
            props:
              className: px-4 py-6 text-lg font-bold
            content: Sovrium
          - type: navigation-menu
            props:
              aria-label: Main navigation
            navItems:
              - label: Dashboard
                href: /dashboard
                icon: layout-dashboard
              - label: Contacts
                href: /contacts
                icon: users
              - label: Settings
                href: /settings
                icon: settings

      - type: container
        element: header
        props:
          className: h-16 border-b flex items-center px-6
        children:
          - type: text
            element: h1
            props:
              className: text-xl font-semibold
            content: Dashboard

      - type: container
        element: main
        props:
          className: flex-1 p-6
        children:
          - type: text
            content: Welcome to your dashboard. Select a section from the sidebar to get started.
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                         | Status |
| -------------------------------------- | --------------------------------------------------------------------------------- | ------ |
| APP-PAGES-LAYOUT-APP-SHELL-PATTERN-001 | A page with sidebar, header, and main components renders a dashboard-style layout | ✅     |
| APP-PAGES-LAYOUT-APP-SHELL-PATTERN-002 | The sidebar renders as a fixed-width panel on the left side                       | ✅     |
| APP-PAGES-LAYOUT-APP-SHELL-PATTERN-003 | The main content area fills remaining width beside the sidebar                    | ✅     |

### Implementation References

- **Schema**: Uses the `sidebar` type plus `container` with `element: header` / `element: main` from `src/domain/models/app/pages/components/index.ts`

---

## US-PAGES-LAYOUT-APP-SHELL-PATTERN-002: Sidebar Navigation Items

**As a** developer,
**I want to** place a navigation component inside a sidebar with nav items and active state,
**so that** users see a vertical menu that highlights the current page.

### Configuration

```yaml
pages:
  - name: app
    path: /app
    components:
      - type: sidebar
        props:
          className: w-60 bg-slate-800 text-slate-200
        children:
          - type: navigation-menu
            props:
              aria-label: App navigation
              orientation: vertical
            navItems:
              - label: Overview
                href: /app
                icon: home
              - label: Reports
                href: /app/reports
                icon: bar-chart-2
              - label: Team
                href: /app/team
                icon: users
              - label: Billing
                href: /app/billing
                icon: credit-card
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                       | Status |
| -------------------------------------- | ------------------------------------------------------------------------------- | ------ |
| APP-PAGES-LAYOUT-APP-SHELL-PATTERN-004 | Navigation items inside sidebar render as a vertical menu with labels and icons | ✅     |

### Implementation References

- **Schema**: Uses the `navigation-menu` component type with `navItems` from `src/domain/models/app/pages/components/index.ts`

---

## Regression Tests

| Spec ID                                         | Workflow                                        | Status |
| ----------------------------------------------- | ----------------------------------------------- | ------ |
| `APP-PAGES-LAYOUT-APP-SHELL-PATTERN-REGRESSION` | App shell layout composes and renders correctly | `[ ]`  |

---

## Coverage Summary

| User Story                            | Title                    | Spec Count           | Status   |
| ------------------------------------- | ------------------------ | -------------------- | -------- |
| US-PAGES-LAYOUT-APP-SHELL-PATTERN-001 | Basic App Shell          | 3                    | Complete |
| US-PAGES-LAYOUT-APP-SHELL-PATTERN-002 | Sidebar Navigation Items | 1                    | Complete |
| **Total**                             |                          | **4 + 1 regression** |          |
