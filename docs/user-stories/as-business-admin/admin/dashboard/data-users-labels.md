# US-ADMIN-DASHBOARD-DATA-USERS-LABELS: Roles and groups by their labels, and one row menu

> **Feature Area**: Native Admin Dashboard — the Users directory and its Invite dialog
> **Schemas**:
>
> - Config — `src/domain/models/app/auth/roles/label.ts` (`auth.roles[].label`), `src/domain/models/app/auth/groups/group.ts` (`auth.groups[].label`)
> - Wire — `src/domain/models/api/admin/invitations/lifecycle.ts` (`roleLabel`), `src/domain/models/api/admin/users/roles.ts` (`label`), `src/domain/models/api/admin/users/groups.ts` (`label`), `src/domain/models/api/admin/users/directory.ts` (`roleLabel`, `groupLabels`)
> - Config reference — `src/admin/config/pages/data/users.ts`, `src/admin/config/pages/data/dashboard-data-users.page.json` (the role, group and ban row actions)
>
> **API Routes**: `GET /api/admin/roles`, `GET /api/admin/groups`, `GET /api/admin/users` (reads only)
> **E2E Specs**: `specs/admin/dashboard/data-users-labels.spec.ts`
> **Status**: `[x]` Complete

## Overview

`US-ADMIN-DASHBOARD-AUTH-ENDUSERS` owns the Users directory, the account page and the Invite dialog. This story owns two things about them: roles and groups read by their labels rather than by their configuration identifiers (`accounting-read`, `admin-viewer`), and a row carries one `…` menu, whatever the number of action columns the grid declares.

## US-ADMIN-DASHBOARD-DATA-USERS-LABELS: Read roles and groups by their readable names, from one menu per row

**As a** business admin administering accounts in the console,
**I want to** read roles and groups as words rather than identifiers, from one menu per row,
**so that** I grant and read access without decoding configuration identifiers, from one place per account.

### The contract

**The console shows a role or a group by its label**, in this order (DEC-652 D):
the `label` the app declares on `auth.roles[]` or `auth.groups[]` (a `$t:` key is
read in the operator's console language); else, for a built-in role, the
console's own words — "Admin", "Member", "Viewer", and "Admin (read-only)" for
the read-only console tier `admin-viewer`; else the name made readable, its
hyphens as spaces and its first letter capitalised (`accounting-read` reads
"Accounting read", `equipe-a` "Equipe a"). A built-in role may be listed with
nothing but a `label` to rename it. The name stays the identity every write,
every permission (`group:<name>`) and every sign-in landing uses, and nothing
about what is stored changes.

**The reads carry both.** `GET /api/admin/roles` and `GET /api/admin/groups` rows carry `label`, the words above, always present. `GET /api/admin/users` rows carry `roleLabel`, always present, and `groupLabels`, present exactly when `groups` is
and in the same order. Sorting, `?q=`, Change role and Change groups keep using
the names.

**One row menu.** When a grid draws its row actions as a menu
(`rowActions.display: 'menu'`), every action column the caller can see contributes
to ONE menu per row, its items in column order. A column the caller's capability
removes contributes nothing, so a console viewer's menu holds Open alone. The platform rule is `APP-PAGES-DATATABLE-ROWMENU-009`.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                      | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DASHBOARD-DATA-USERS-057           | The Invite dialog offers each role — custom, console tier and built-in alike — by its label, and no option shows an identifier: "Accounting read" for an undeclared custom role, "Admin (read-only)" for the console tier; the invitation it sends is written under the role's name                                            | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-058           | The directory shows an account's role, and one chip per group, by their labels — never by their identifiers — while the role the account holds is still the name                                                                                                                                                               | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-059           | `GET /api/admin/roles` and `GET /api/admin/groups` rows carry `label` beside `name` — the name made readable when nothing else names it, "Admin (read-only)" for the console tier — and each `GET /api/admin/users` row carries `roleLabel` and `groupLabels` beside the `role` and `groups` it is written with                | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-060           | Each directory row carries ONE actions menu holding Open, then Change role and Change groups, and on a colleague's row End all sessions, Ban and Delete account; a console viewer, who may read the directory and may not administer accounts, finds one menu holding Open alone                                               | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-061           | A `label` an app declares on a role or a group is what the reads, the directory and the Invite dialog show — over the console's words for a built-in, which a label may rename — a `$t:` label reads in the operator's console language, and every write still takes the name                                                  | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-062           | Each `GET /api/admin/invitations` item carries `roleLabel` beside the `role` it holds, resolved as the directory resolves it, and the pending invitations list shows that label — never the role's identifier                                                                                                                  | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-073           | An account nobody has claimed yet — created for a person the data names, with no way to sign in and no pending invitation, as `sovrium seed` writes an `unclaimed: true` entry — reads "Not yet claimed" on Users and `unclaimed: true` in the directory read, never "Active"; an account someone signs in with reads "Active" | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-REGRESSION-11 | An admin reads roles and groups by their readable names in the reads, the directory and the Invite dialog, invites under a readable name and finds the name stored, and each row carries one menu — Open alone for a console viewer                                                                                            | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                 | Spec file                                         |
| ------------------------------------------------------------- | ------------------------------------------------- |
| ADMIN-DASHBOARD-DATA-USERS-057 .. -062, -073 + -REGRESSION-11 | `specs/admin/dashboard/data-users-labels.spec.ts` |

### Implementation References

- **Roles read**: `src/application/use-cases/admin/roles-read-operations.ts`
- **Console config**: `ROLE_OPTIONS_SOURCE` and `GROUP_OPTIONS_SOURCE` take `labelKey: 'label'`; the Role and Groups columns show `roleLabel` and `groupLabels`
- **Row menu**: `src/presentation/islands/data-table/row-actions/`

## Out of scope

- **Which roles the Invite dialog offers** : every declared role, the console tiers and grant-only roles included.
- **The directory, the account page and their row gestures** — `US-ADMIN-DASHBOARD-AUTH-ENDUSERS`.

## Dependencies

- `US-ADMIN-DASHBOARD-AUTH-ENDUSERS` — owns the directory and the Invite dialog these criteria are read on.
- `US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-ACTIONS` — owns the one-menu-per-row rule (`APP-PAGES-DATATABLE-ROWMENU-009`).
