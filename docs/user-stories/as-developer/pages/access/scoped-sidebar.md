# Scoped Sidebar

> **Feature Area**: Pages — Sidebar filtered by `$currentUser.assignments`
> **Schema**: existing layout/sidebar schema with `$currentUser.assignments.<tableSlug>` data binding
> **E2E Specs**: `specs/pages/access/scoped-sidebar.spec.ts`

---

## Overview

A **scoped sidebar** filters its navigation tree by the requesting user's `user_access` rows. It uses `$currentUser.assignments.<tableSlug>` to query the records the user is entitled to, then renders one sidebar entry per record. The technique is generic — it composes existing primitives (`dataSource.filter` + `$currentUser.assignments`) and works on any access-gated page, not just portal shells.

A customer-admin with three projects sees three sidebar entries; an engineer with the global admin role sees the entire tree (admin bypasses the scope filter). When the active assignment changes (via the [active-scope session API](../../authentication/active-scope-session.md)), the sidebar re-renders to reflect the new context.

This is the navigation-layer companion to [post-login-landing.md](../../authentication/post-login-landing.md) (per-role landing) and [active-scope-session.md](../../authentication/active-scope-session.md) (active-scope cookie API). Together the three express the customer-portal experience without any portal-specific schema concept.

---

## US-PAGES-ACCESS-SCOPED-SIDEBAR: Scoped Sidebar

**As a** developer,
**I want to** sidebar navigation to render only entries the current user has access to,
**so that** customers see only their projects/clients without designer intervention, while admins see the complete tree.

### Configuration

```yaml
pages:
  - name: portal-shell
    path: /portal/*
    access: authenticated
    layout:
      sidebar:
        - dataSource:
            table: projects
            filter:
              - field: id
                operator: in
                value: $currentUser.assignments.projects
            sort:
              - field: name
                direction: asc
          activeIndicator: $currentUser.activeAssignment
          template:
            label: $record.name
            href: /portal/projects/$record.id
            archivedField: archived # Hide records where archived=true
```

### Configuration (Typed reference form)

The shorthand `value: $currentUser.assignments.projects` above expands to a typed discriminated reference. Either form is accepted by the parser; the typed form is useful when generating configs from code or when you need explicit static typing in TypeScript:

```yaml
pages:
  - name: portal-shell
    path: /portal/*
    access: authenticated
    layout:
      sidebar:
        - dataSource:
            table: projects
            filter:
              - field: id
                operator: in
                value:
                  kind: currentUser
                  path:
                    kind: assignment
                    tableSlug: projects
          activeIndicator: $currentUser.activeAssignment
          template:
            label: $record.name
            href: /portal/projects/$record.id
            archivedField: archived
```

The `path` discriminator supports three variants: `{ kind: 'scalar', name: 'id' | 'email' | 'role' | 'isUnrestricted' }` for direct user attributes, `{ kind: 'assignment', tableSlug: '<table>' }` for the flattened `record_ids[]` per scope table, and `{ kind: 'activeAssignment' }` for the cookie-driven currently-active assignment (single record only — see [active-scope-session.md](../../authentication/active-scope-session.md)).

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-ACCESS-SIDEBAR-001          | Sidebar renders one entry per record matching `$currentUser.assignments.<tableSlug>`                                                                                     | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-002          | Better Auth global admin (`isUnrestricted=true`) sees ALL records in the table (admin bypasses scope filter)                                                             | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-003          | Active-scope cookie change triggers sidebar re-render with updated `activeIndicator`                                                                                     | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-004          | Records with `archived=true` are hidden when `archivedField` is set on the sidebar template                                                                              | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-005          | Empty assignment list renders an empty sidebar (no entries; optional empty-state copy)                                                                                   | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-REGRESSION   | User can complete full scoped-sidebar workflow                                                                                                                           | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-006          | A sidebar section never lists the records of a table the visitor may not read                                                                                            | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-REGRESSION-2 | A sidebar lists only the tables its visitor may read                                                                                                                     | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-007          | A sidebar entry whose address comes whole from its record links to it when it is a path on this site or a web address, and is drawn but leads nowhere otherwise          | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-008          | A sidebar entry whose record holds an address on another site opens it in a new tab with no handle on the app; one whose record holds a page of this site opens in place | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-009          | A sidebar entry whose `href` writes `mailto:` or `tel:` in front of a record value links to that one address: a value cannot add a subject, a copy or a second recipient | ✅     |
| APP-PAGES-ACCESS-SIDEBAR-010          | A record value inside a path the `href` writes is one segment of it; a value that cannot be one leaves its entry drawn but leading nowhere                               | ✅     |

### Composition Note

A scoped sidebar composes:

1. **The layout/sidebar schema**, with its `archivedField` and `activeIndicator` template hints
2. **The `$currentUser.assignments.<table>`** resolver (`src/domain/models/app/pages/components/data-source.ts`)
3. **The `$currentUser.activeAssignment`** resolver (same)
4. **`dataSource.filter`** with `operator: in`
5. The active-scope cookie set by [active-scope-session.md](../../authentication/active-scope-session.md)

### Competitive Precedent

- **Noloco / Softr** — Sidebar visibility rules are per-role (UI-only) and do not filter individual records based on logged-in-user lookups.
- **Stacker** — Navigation is tied to layouts; per-record sidebar filtering requires custom per-app config.
- **Airtable Interfaces** — Pages are configured per-base; per-user filtered navigation is not available.
- **Memberstack** — No row-level data model; sidebar/element gating is plan-based, not record-based.

### Implementation References

- **Schema**: existing `pages[].layout.sidebar` schema. The `dataSource.filter[].value` accepts `$currentUser.assignments.<table>` via the `CurrentUserPathSchema` resolver
- **Re-render**: client-side hook subscribes to `sovrium_active_assignment_*` cookie changes (set by the [active-scope session API](../../authentication/active-scope-session.md))
- **Empty state**: when assignments resolve to `[]`, render the empty-state slot if provided
