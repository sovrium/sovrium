# Why there is no authorization Effect service

> This file records a decision, _do not build an authorization Effect service_, and answers the
> question its name asks.

---

## The answer

**The permission evaluator is a set of pure, synchronous domain functions. It
takes no dependencies, performs no I/O, and therefore has nothing for an Effect
service to inject.**

```ts
// src/domain/models/app/auth/permission-evaluation.ts
export const evaluatePermission = (
  permission: PermissionValue | undefined,
  caller: PermissionCaller | undefined,
  policy: PermissionPolicy
): PermissionDecision => {
  /* … */
}
```

Three arguments in, one value out. Wrapping that in a `Context.Tag` would buy a
`Layer`, a `Live` implementation, a test double, and an `Effect.gen` at every
call site — in exchange for injecting nothing.

Effect appears in Sovrium's authorization path in exactly one place, and it is
the place that _does_ I/O: resolving the caller's `user_access` overlay roles
and row-level scope context (`row-level-guard.ts`,
`buildRowLevelGuardContext`). That program runs once per request, resolves a
principal, and hands plain values to the pure evaluator. See
`authorization-better-auth-integration.md`.

---

## What the pure core actually looks like

### The decision, not a boolean

```ts
export type PermissionDecision =
  { readonly kind: 'allow' } | { readonly kind: 'unauthorized' } | { readonly kind: 'denied' }
```

A boolean cannot carry the 401-vs-404 split, and that split is a **security
property**, not a formatting choice: "log in and try again" is a legitimate
answer to an anonymous caller at the `'authenticated'` rung, but a **role**
denial must not confirm that the resource exists (standing rule **S1**). Callers
that genuinely only need a yes/no wrap the result in `permits(decision)`.

### The policy pair, required by construction

```ts
export interface PermissionPolicy {
  readonly whenUndeclared: UndeclaredPolicy
  readonly adminOverride: AdminOverride
}
```

This is the design decision worth understanding, because it is why the module
exists at all.

The permission ladder — `'all'` / `'authenticated'` / role array, plus the
`'admin'` override — does not itself answer one question: _what does an **undeclared**
permission mean here?_ The answer differs by site, and **deliberately**: a bucket's `sign` defaults
to admin-only while the same bucket's `upload` defaults to the write grant, and
inverting either breaks a pinned spec. So the module makes the choice **impossible to make by
accident** — the undeclared default is a required, named argument. A call site cannot evaluate a
permission without saying, in the code, which default it wants.

| `UndeclaredPolicy`               | Meaning                                                                                               | Example pin                    |
| -------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------ |
| `DENY_WHEN_UNDECLARED`           | Secure by default — nobody                                                                            | `API-TABLES-LIST-006`          |
| `OPEN_WHEN_UNDECLARED`           | Everybody. Right for a **restriction**: a `fields[].read` entry that does not exist restricts nothing | `APP-AI-CHAT-TRIGGER-013/-014` |
| `ADMIN_ONLY_WHEN_UNDECLARED`     | Reserved to `admin` — deliberately the inverse of `grantWhenUndeclared` on the same bucket            | `APP-BUCKETS-SIGNED-URLS-045`  |
| `MEMBER_ONLY_WHEN_UNDECLARED`    | Exactly `member`. **No live call site** — kept as a nameable answer                                   | (see the source note)          |
| `ANY_NON_VIEWER_WHEN_UNDECLARED` | Every built-in role except `viewer` — the bare-table default                                          | `omittedOperationIsOpen`       |
| `grantWhenUndeclared(allowed)`   | Defer to a grant the call site computed                                                               | `APP-BUCKETS-PERM-013/-014`    |

| `AdminOverride`               | Meaning                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- |
| `'no-admin-override'`         | The grant is the whole truth — a form's `access.require: ['editor']` hides it from an admin too       |
| `'admin-outranks-role-list'`  | Admin satisfies any declared role array; an undeclared permission still goes through the policy above |
| `'admin-outranks-everything'` | Admin passes before anything else is consulted                                                        |

### Why the caller is optional

`PermissionCaller | undefined` — `undefined` means **anonymous**, which is a
different state from "a session whose role matches nothing". A signature that takes a role string
has no way to express "no session", so it could not evaluate `'authenticated'`.

`PermissionCaller.role` is itself optional, meaning "there is a session but its
role is not resolved" — a real state, because resolving a role can cost a
database round-trip on hot paths where the ladder provably never reads it (a
bucket `GET` backs every image on every page; DEC-072 §8). It fails **closed**:
an unresolved role matches no role list and satisfies no role-shaped undeclared
policy. Use it only after `classifyPermissionRung` has shown the permission is
not a role array.

### Rung order

```
1. adminOverride === 'admin-outranks-everything' && caller is admin  -> allow
2. permission undefined                                             -> the site's named UndeclaredPolicy
3. permission === 'all'                                             -> allow, caller never consulted
4. anonymous: 'authenticated' -> unauthorized (401) ; role array -> denied (404)
5. 'authenticated' with a session                                   -> allow, whatever the role
6. role array -> admin override if granted, else role/group match
```

`evaluatePermissionForRoles(permission, effectiveRoles, policy)` is the
most-permissive-wins form over a caller's several roles (global Better Auth role

- `user_access` overlay roles + `group:<name>` memberships). The combining rule
  is **union, not intersection**.

---

## Enforcement

`sovrium/no-inline-permission-ladder` is `'error'` across `src/**`
(`eslint/authorization.config.ts`): a hand-rolled copy of the ladder is a lint failure.

---

## Related documentation

- [The dual-layer architecture](./authorization-dual-layer-architecture.md)
- [Better Auth integration — where the I/O lives](./authorization-better-auth-integration.md)
- [Field-level permissions](./authorization-field-level-permissions.md)
- [Error handling — the 401/404 split](./authorization-error-handling.md)
