# App Shell Sidebar Layout

> **Feature Area**: Pages - Layout Components
> **Schema**: `src/domain/models/app/pages/components/` → `container` type with `variant: sidebar`, `tag: header`, `tag: main`
> **E2E Specs**: `specs/pages/layout/app-shell-sidebar.spec.ts`

## US-PAGES-LAYOUT-APP-SHELL-SIDEBAR: App Shell Sidebar Layout

**As a** developer,
**I want to** configure an app shell layout with a sidebar, header, and main content area,
**so that** users see a standard dashboard layout with persistent navigation.

### Acceptance Criteria

| Spec ID                | Criterion                                                      | Status |
| ---------------------- | -------------------------------------------------------------- | ------ |
| APP-PAGES-APPSHELL-001 | A page with sidebar + header + main renders a dashboard layout | ✅     |
| APP-PAGES-APPSHELL-002 | Sidebar renders as a fixed-width panel on the left             | ✅     |
| APP-PAGES-APPSHELL-003 | Main content fills remaining width beside the sidebar          | ✅     |
| APP-PAGES-APPSHELL-004 | Navigation items inside sidebar render as a vertical menu      | ✅     |

### On the shadcn/ui anatomy

This shell composes a `container` and a vertical `navigation-menu`; it is not the `sidebar` component, so shadcn/ui's Sidebar anatomy (`US-PAGES-NAVIGATION-SIDEBAR-GROUPS`) does not reach it. The menu inside it is a `navigation-menu`, whose part names are set out in `US-PAGES-LAYOUT-NAVIGATION` (`APP-PAGES-NAV-013`). The four criteria above read the layout, not the markup.

### Implementation References

- **E2E Spec**: `specs/pages/layout/app-shell-sidebar.spec.ts`
