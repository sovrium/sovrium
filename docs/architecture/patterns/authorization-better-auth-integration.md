# Better Auth integration — the identity layer

_Who is calling, and what roles do they hold?_ Everything below resolves a
principal. Nothing below decides access — that is the policy layer, documented
in [why there is no authorization Effect service](./authorization-effect-service.md).

> Verify any claim below against the file it names.

---

## What Better Auth actually supplies

`src/infrastructure/auth/better-auth/` — factory pattern
(`createAuthInstance(authConfig?)`), exposed to the application as an Effect
`Context.Tag` (`Auth`) with `getSession` / `requireSession`. Details:
`docs/infrastructure/framework/better-auth.md`.

The session it resolves (`src/application/ports/contracts/user-session.ts`) carries
identity and binding, **not** authorization:

```ts
interface UserSession {
  readonly id: string
  readonly userId: string
  readonly token: string
  readonly expiresAt: Date
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly ipAddress: string | null
  readonly userAgent: string | null
  readonly impersonatedBy: string | null
  readonly activeOrganizationId: string | null
}
```

The user's **global role** lives on the Better Auth `user` row and is owned by
the admin plugin. `admin-role-guards.ts` intercepts the writes to it with
`before` hooks, because Better Auth itself stores any string verbatim:

- **400** on `/admin/set-role`, `/admin/create-user`, `/admin/update-user` when
  the role is not assignable for this app (built-ins ∪ admin-tier names ∪
  `auth.roles[]`);
- **409** when a role change would remove the last non-banned admin;
- **403** on `/admin/impersonate-user` for an admin-tier target — upstream only
  protects the roles listed in `adminRoles`, pinned to `['admin']`.

> That 403 is **not** a counter-example to the 404 rule. It is an admin-plane
> guard on an operation whose target the caller already named and can already
> enumerate through the admin console; there is nothing left to disclose. The
> 404 rule governs **resource** access. See
> [error handling](./authorization-error-handling.md).

---

## The three role sources, and why there are three

A caller can hold more than one role at once, from three independent places:

| Source                          | Where it lives                                         | Resolved by                                                 |
| ------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| **Global role**                 | Better Auth `user.role`                                | the session                                                 |
| **Groups**                      | `auth.groups[]` in the app config; membership per user | referenced in a permission as `group:<name>`                |
| **`user_access` overlay roles** | the `user_access` junction table                       | `repo.fetchUserAccessRoles(userId)` in `row-level-guard.ts` |

The overlay is the scoping mechanism for groupings inside one organisation
(`UserAccessRowSchema` in `src/domain/models/app/tables/permissions.ts`): one row grants a user access to
one or more **records** in one **app table** with a **specific role**. It is
fully table-agnostic — `table_slug` is any string from `auth.scopeTables`, and
`role` is any string from `auth.roles[].name`. The overlay role is
**independent** of the global one: a Better Auth `member` may hold a
`customer-admin` row for a specific scope.

### Customer organisations are a second axis, not a fourth role

> Built by the tenant-mode programme
> ([ADR-185](../decisions/185-customer-organisations-on-better-auth.md)). Nothing below applies to an
> app that declares no customer organisations: it has one organisation, `sovrium-org`, for everybody.

When the config declares customer organisations, each customer is one Better Auth organisation, and
`auth.member.role` (`owner` or `member`) says what a person may do **inside** it. It never becomes
one of the roles above, and none of them opens an organisation.

- `activeOrganizationId` on the session is a preference. The member row is read on every request, and
  without a live one the caller has no organisation.
- The limit to one organisation is applied to the statement, through the `OrganizationBoundary` it
  requires, before any role, group or overlay is judged. A group or an overlay grants inside it.
- An organisation that is not the caller's and one that does not exist both answer 404.
- Groups stay instance-wide, on the reserved `sovrium-org`.

### Roles and groups share one string space

Table permissions address both through the same array — a bare entry is a role,
a `group:`-prefixed entry is a group. So a group named the same as a role makes
a rule ambiguous, and the config validator **rejects** it, checking against
built-ins ∪ admin-tier names ∪ `auth.roles[]`. Admin-tier names are in that set
even though they are never declared in config: they are assignable at runtime
and confer admin-dashboard access, so a group called `operator` would collide
with a genuinely privileged role.

---

## Resolving the principal

Two entry points, and using the wrong one is a silent denial rather than an
error.

### From a request that will read rows

```ts
// src/presentation/api/tables/row-level-guard.ts
const guard = await resolveGuardForTable(session, userRole, table, app)
// -> { current: CurrentUserContext, effectiveRoles: readonly string[] } | undefined
```

`resolveGuardForTable` returns `undefined` when the table declares no
`rowLevelPermissions` — no round-trip is spent. Otherwise
`buildRowLevelGuardContext` loads the row-level scope context **and** merges the
overlay roles onto the global role.

**It fails closed on error, deliberately.** If `fetchUserAccessRoles` faults, the
handler logs and proceeds with an empty overlay, so a user whose access
_depends_ on an overlay role is denied. Making it permissive would turn a lookup
fault into an authorization bypass. The repository already returns an empty list
for the one expected condition (no `user_access` table yet), so reaching that
handler means an unexpected fault — which is why it logs.

### From an SSR session

```ts
// src/domain/models/app/tables/read-access-plan-service.ts
const principal = readPrincipalFromSession(session)
// -> { role, effectiveRoles, isAuthenticated }
```

`ReadPrincipal` keeps two fields that answer different questions:

- `role` — the **primary** role. The field-level _default rules_ key off it
  (`viewer` sees name/title only; `member` cannot see `salary`).
- `effectiveRoles` — the primary role **plus** every `group:<name>` reference
  **plus** every `user_access` overlay role. The **table-level** gate iterates
  this, most-permissive-wins.

Gating the table on the primary role alone would ignore group grants: a table granted to
`group:finance` is visible to a member of that group on every surface, SSR included. Applying the
field-level default rules across every effective role would go the other way and
let a group membership lift a default restriction that names no group at all.

`readPrincipalFromSession` folds the overlays in **once**, so every render surface has the same
answer.

---

## Passing the principal to the policy layer

```ts
evaluatePermission(permission, { role, groups }, policy) // one caller
evaluatePermissionForRoles(permission, effectiveRoles, policy) // union, most-permissive-wins
```

The `*ForRoles` family in `src/domain/models/app/auth/permission-evaluator-service.ts`
(`hasReadPermissionForRoles`, `hasCreatePermissionForRoles`,
`hasUpdatePermissionForRoles`, `hasDeletePermissionForRoles`) is the form to use
wherever the caller may hold more than one role. Passing `session.role` alone to
the single-role form where an overlay exists denies access silently.

### A session whose role is not resolved

`PermissionCaller.role` is optional, meaning "there is a session, but its role
has not been resolved". This is a real state: resolving a role costs a database
round-trip on hot paths where the ladder provably never reads it — a bucket
`GET` backs every image on every page (DEC-072 §8). `SESSION_WITH_UNRESOLVED_ROLE`
is the named value. It **fails closed**, and it is only correct after
`classifyPermissionRung` has shown the permission is not a role array.

---

## Related documentation

- [The dual-layer architecture](./authorization-dual-layer-architecture.md)
- [Why there is no authorization Effect service](./authorization-effect-service.md)
- [Authorization in API routes](./authorization-api-routes.md)
- [Error handling — the 401/404 split](./authorization-error-handling.md)
- [Better Auth infrastructure reference](../../infrastructure/framework/better-auth.md)
