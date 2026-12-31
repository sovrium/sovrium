# `$currentUser` References in Data Source Filters

> **Feature Area**: Pages — Data Binding (multi-tenant filter values)
> **Schema**: `src/domain/models/app/pages/components/data-source.ts`
> **E2E Specs**: `specs/pages/data-components/data-binding/current-user-references.spec.ts`

---

## Overview

Sovrium pages can filter records based on the **authenticated session user** by using
`$currentUser.<path>` references inside `dataSource.filter[].value`. References are resolved
server-side per request (never cached across users) and fail safely with `401` when the request is
unauthenticated. Combined with the `user_access` junction and row-level permissions, this enables
multi-tenant portal pages where each customer sees only the records they have been granted access
to.

The reference shape is a typed discriminated value
(`{ kind: 'currentUser', path: ... }`), matching Noloco's `Logged_In_User_Email`
and Airtable Interfaces' `current logged-in user` typed-placeholder pattern.
String-template sugar (`'$currentUser.id'`) is accepted in YAML/TS configs and
expanded by the config loader before validation.

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-CURRENT-USER-REFERENCES: `$currentUser` References

**As a** developer,
**I want to** reference the logged-in user inside `dataSource.filter` values,
**so that** I can build pages that automatically scope records to the
viewing user without writing per-page filter logic.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: customer-admin
    - name: customer-member
  scopeTables: [clients, projects]

tables:
  - name: tickets
    fields:
      - name: title
        type: single-line-text
      - name: client_id
        type: relationship
        relatedTable: clients

pages:
  - name: my-tickets
    path: /portal/tickets
    components:
      - type: list
        dataSource:
          table: tickets
          filter:
            # All tickets whose client_id is in the user's accessible clients
            - field: client_id
              operator: in
              value: $currentUser.assignments.clients
```

### Resolved Paths

| Template sugar                                | Resolved value                                                 |
| --------------------------------------------- | -------------------------------------------------------------- |
| `$currentUser.id`                             | Better Auth user UUID                                          |
| `$currentUser.email`                          | Authenticated user's email                                     |
| `$currentUser.role`                           | App-configured role (any string in `auth.roles`)               |
| `$currentUser.isUnrestricted`                 | `true` for Better Auth global admins (bypass)                  |
| `$currentUser.assignments.<tableSlug>`        | UUID array — flattened union of `record_ids` rows              |
| `$currentUser.assignments.<tableSlug>.<role>` | The same, from the grants made under that role only            |
| `$currentUser.activeAssignment`               | `{ tableSlug, recordId } \| null` (set by the tenant switcher) |

### Structured `value.path` Form (Equivalent to Template Sugar)

Both YAML/TS configs accept either the string-template sugar (above) or the
fully-typed `{ kind: 'currentUser', path: ... }` object. The string is
resolved by the config loader at startup; the structured object is the
schema-level representation.

```yaml
# Equivalent to value: $currentUser.id
filter:
  - field: author_id
    operator: eq
    value:
      kind: currentUser
      path:
        kind: scalar
        name: id

# Equivalent to value: $currentUser.assignments.clients
filter:
  - field: client_id
    operator: in
    value:
      kind: currentUser
      path:
        kind: assignment
        tableSlug: clients

# Equivalent to value: $currentUser.activeAssignment
filter:
  - field: client_id
    operator: eq
    value:
      kind: currentUser
      path:
        kind: activeAssignment
```

### Filter Context Coverage

The `{ kind: 'currentUser', path: ... }` discriminated value is accepted in
**every** location where `dataSource.filter[].value` or `collection.filter[].value`
is permitted by the schema. The four parent contexts below show realistic
configurations for each — a portal page, a reusable component, a nested child
component, and a collection (template) page.

#### Context 1: `pages.components.dataSource.filter.value.path`

A page-level component fetches records scoped to the authenticated user via
`$currentUser.assignments.<table>`:

```yaml
pages:
  - name: my-tickets
    path: /portal/tickets
    components:
      - type: table
        dataSource:
          table: tickets
          filter:
            - field: client_id
              operator: in
              value:
                kind: currentUser
                path:
                  kind: assignment
                  tableSlug: clients
```

#### Context 2: `components.dataSource.filter.value.path`

A reusable top-level component (defined under the root `components:` key) uses
`$currentUser.id` to filter records by the author column:

```yaml
components:
  - name: my-drafts-list
    type: list
    dataSource:
      table: posts
      filter:
        - field: author_id
          operator: eq
          value:
            kind: currentUser
            path:
              kind: scalar
              name: id
```

#### Context 3: `components.children.dataSource.filter.value.path`

A nested child component (e.g., a `table` inside a `record-detail-view`)
filters its rows by the user's `activeAssignment` for tenant scoping:

```yaml
components:
  - name: tenant-dashboard
    type: container
    children:
      - type: table
        dataSource:
          table: invoices
          filter:
            - field: client_id
              operator: eq
              value:
                kind: currentUser
                path:
                  kind: activeAssignment
```

#### Context 4: `pages.collection.filter.value.path`

A collection (template) page restricts which records generate routes to those
the user can access — only the user's assigned projects produce a detail page:

```yaml
pages:
  - name: project-detail
    path: /portal/projects/:slug
    collection:
      table: projects
      slugField: slug
      filter:
        - field: id
          operator: in
          value:
            kind: currentUser
            path:
              kind: assignment
              tableSlug: projects
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                    | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-CURRENTUSER-001          | `op: in` + `$currentUser.assignments.<table>` returns only assigned records                                                                  | ✅     |
| APP-PAGES-DATA-CURRENTUSER-002          | `$currentUser.id` resolves to Better Auth user UUID                                                                                          | ✅     |
| APP-PAGES-DATA-CURRENTUSER-003          | `$currentUser.role` resolves to the app-configured role string                                                                               | ✅     |
| APP-PAGES-DATA-CURRENTUSER-004          | `$currentUser.email` resolves to the user's email                                                                                            | ✅     |
| APP-PAGES-DATA-CURRENTUSER-005          | `$currentUser.isUnrestricted = true` for Better Auth global admin (bypass scope)                                                             | ✅     |
| APP-PAGES-DATA-CURRENTUSER-006          | `$currentUser.assignments.<table>` returns `[]` when user has no rows                                                                        | ✅     |
| APP-PAGES-DATA-CURRENTUSER-007          | `$currentUser.assignments.<table>` flattens `record_ids` across all matching rows                                                            | ✅     |
| APP-PAGES-DATA-CURRENTUSER-008          | Unauthenticated request to a page using `$currentUser` returns 401                                                                           | ✅     |
| APP-PAGES-DATA-CURRENTUSER-009          | SSR resolves `$currentUser` per-request (no caching across users)                                                                            | ✅     |
| APP-PAGES-DATA-CURRENTUSER-010          | `$currentUser.activeAssignment` reflects tenant-switcher cookie                                                                              | ✅     |
| APP-PAGES-DATA-CURRENTUSER-REGRESSION   | User can complete full `$currentUser` workflow                                                                                               | ✅     |
| APP-PAGES-DATA-CURRENTUSER-011          | A table-bound list with an item template shows only the rows of the signed-in user                                                           | ✅     |
| APP-PAGES-DATA-CURRENTUSER-012          | A table placed inside a container resolves the signed-in user as the same table does at the top level                                        | ✅     |
| APP-PAGES-DATA-CURRENTUSER-013          | A kanban placed inside a container shows only the cards of the signed-in user                                                                | ✅     |
| APP-PAGES-DATA-CURRENTUSER-014          | A calendar placed inside a container shows only the events of the signed-in user                                                             | ✅     |
| APP-PAGES-DATA-CURRENTUSER-015          | A gallery placed inside a container shows only the cards of the signed-in user                                                               | ✅     |
| APP-PAGES-DATA-CURRENTUSER-016          | A chart placed inside a container aggregates only the rows of the signed-in user                                                             | ✅     |
| APP-PAGES-DATA-CURRENTUSER-017          | A KPI placed inside a container counts only the rows of the signed-in user                                                                   | ✅     |
| APP-PAGES-DATA-CURRENTUSER-018          | A timeline placed inside a container draws only the bars of the signed-in user                                                               | ✅     |
| APP-PAGES-DATA-CURRENTUSER-019          | A table-bound list placed inside a container shows only the rows of the signed-in user                                                       | ✅     |
| APP-PAGES-DATA-CURRENTUSER-REGRESSION-2 | Every data component on a my-work page shows only the work of the signed-in user                                                             | [ ]    |
| APP-PAGES-DATA-CURRENTUSER-020          | A filter on the assignments of one grant role (`path: { kind: assignment, tableSlug, role }`) lists only the records granted under that role | ✅     |
| APP-PAGES-DATA-CURRENTUSER-021          | The string form `$currentUser.assignments.<table>.<role>` filters a page exactly as the structured form does                                 | ✅     |
| APP-PAGES-DATA-CURRENTUSER-022          | A filter on `$currentUser.email` lists nothing for a reader whose account holds no email, never the records whose value is empty             | ✅     |
| APP-PAGES-DATA-CURRENTUSER-REGRESSION-3 | A project manager's page lists the projects she manages and none she only follows                                                            | [ ]    |

### One resolution, wherever the component sits (APP-PAGES-DATA-CURRENTUSER-011..019)

`$currentUser.*` is resolved in ONE place — `resolveCurrentUserFilters` in `src/presentation/render/resolve/data-source-resolver.ts`. A `$currentUser.*` token in any data component's `dataSource.filter` resolves the same way — the same values, the same 401 on an anonymous request — whether the component is a server-resolved one or an island, and at any depth of containers (DEC-176), as `$param` does. Each spec seeds two owners whose tasks carry different statuses, so a chart or a KPI that read the wrong set is told apart from the right one.

### An assignment narrowed to one grant role (APP-PAGES-DATA-CURRENTUSER-020, -021)

A grant carries a role — the same person can manage one project and follow another as a client. The
path takes an optional `role`, so a "projects I manage" page differs from a "projects I follow"
page; without it, the path returns every record granted in the table, whatever the role. A page
filter, a row rule and an automation run started by a person read the same resolver, so the role
narrows all three the same way (the row-rule side is pinned in the row rule membership story). A
role the app does not declare in `auth.roles` is refused before the app starts.

### A value the reader does not have matches nothing (APP-PAGES-DATA-CURRENTUSER-022)

A value the reader does not have, such as `$currentUser.email` for an account that holds no email, makes the comparison match nothing in a component's `dataSource.filter`, as it does in a view's filters, a record gate and a sidebar's fetched source. Where a reader value is written into a longer text (a sidebar source's JSON `filter`), it is escaped as the text around it requires, so an email holding a quote cannot end the JSON string early; that half is a unit-level criterion in `src/domain/models/app/pages/current-user-ref.test.ts`. Pointer: `resolveRef` in `src/presentation/render/resolve/current-user-resolver.ts`, beside `resolveCurrentUserScalarValue` and `substituteCurrentUserScalars` in `src/domain/models/app/pages/current-user-ref.ts`.

### Competitive Precedent

- **Noloco** — `Logged_In_User_Email` is a typed placeholder rendered as a chip in the filter editor
  (not a stringly-typed template). Sovrium's `{ kind: 'currentUser', path: ... }` discriminated
  value follows the same posture.
- **Airtable Interfaces** — `current logged-in user` selector. Explicit product restriction: NOT
  supported on publicly shared pages. Sovrium adopts the same restriction (validated at startup for
  public form routes).
- **Retool Embedded** — `current_user.metadata` from JWT custom claims. Sovrium resolves
  `$currentUser` server-side from the session, never from request-supplied parameters.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` —
  `CurrentUserPathSchema`, `CurrentUserRefSchema`, `FilterValueSchema`
- **Auth Config**: `src/domain/models/app/auth/index.ts` — `scopeTables`
  validates the `tableSlug` segment of `assignment` paths at startup
- **Session Resolver**: `src/infrastructure/auth/better-auth/layer.ts` —
  `Auth.getSession(headers)` provides the request-time identity
- **Related**: `tablePermissions.read.when` consumes the same
  resolved `$currentUser` for defense-in-depth row-level enforcement
- **Where it resolves (011..019)**: `resolveIslandShortCircuit` and `stampNestedChild` (`src/presentation/render/resolve/data-source-rows.ts`) hand an island props that carry the resolved literal, and an anonymous request to a page whose only `$currentUser` binding is nested answers 401.
  `stampNestedChild` (`src/presentation/render/resolve/data-source-rows.ts`)
  return a component whose filter still holds the raw token. Route both
  through `resolveCurrentUserFilters` (or a shared step before them) so the
  island props carry the resolved literal, and so an anonymous request to a
  page whose only `$currentUser` binding is nested still answers 401.
