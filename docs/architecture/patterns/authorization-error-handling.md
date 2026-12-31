# Authorization error handling — the 401/404 split

> Verify any claim below against the file it names.

---

## There are two authorization outcomes, not three

```ts
// src/domain/models/app/auth/permission-evaluation.ts
export type PermissionDecision =
  { readonly kind: 'allow' } | { readonly kind: 'unauthorized' } | { readonly kind: 'denied' }
```

| Decision       | HTTP            | When                                                                                       | Why that status                                                                                    |
| -------------- | --------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `allow`        | 200 / 201 / 204 | permitted                                                                                  | —                                                                                                  |
| `unauthorized` | **401**         | the caller is **anonymous** and the permission asks only for a session (`'authenticated'`) | Actionable — "sign in" — and it leaks nothing: the rung already told the world a session suffices. |
| `denied`       | **404**         | refused on **identity or role** grounds                                                    | Confirming the resource exists is itself a disclosure.                                             |

**403 is not in the table, and that is the rule, not an oversight.** A 403 says
"this exists and you may not have it", which is a working enumeration oracle: an
attacker walks the id space and reads existence off the status code even though
every body is empty. Sovrium answers a role denial with the same 404 an absent
resource gets.

Standing rule **S1**: _"Unauthorized access returns 404, not 403
(anti-enumeration)."_

### The one thing that makes this fragile

The status code is only half of it. The **body must be identical too**:

```json
{ "success": false, "message": "Resource not found", "code": "NOT_FOUND" }
```

A 404 carrying a distinguishable body — a different `code`, a different
`message`, a different field order — restores the oracle the status removed.
Every handler under `src/presentation/api/tables/` emits the
literal above; `row-level-guard.ts:317` and `:325` are the row-level pair.

### Why the caller must be optional for this to work at all

`evaluatePermission` takes `PermissionCaller | undefined`, and `undefined` means
_anonymous_ — a different state from "a session whose role matches nothing".
A signature that cannot represent the anonymous case cannot produce the 401/404
split; it can only produce whatever the call site remembered to do.

---

## Where the split is decided

Rungs 3 and 4 of `evaluatePermission`:

```
3. permission === 'all'   -> allow, caller never consulted (anonymous public read works)
4. caller === undefined   -> 'authenticated' yields UNAUTHORIZED (401)
                             a role array  yields DENIED       (404)
```

So the same anonymous request against the same table gets 401 or 404 depending
on **what the config declared**, not on what the handler felt like returning.
That is the property to preserve: a handler that maps every denial to 401
tells an anonymous caller that a role-gated resource exists.

`permits(decision)` collapses the three to a boolean for call sites that map
denials themselves — use it only where the site already knows the answer is 404.

---

## Other statuses that are NOT authorization

Do not fold these into the split; they answer different questions and mixing
them re-creates the oracle:

| Status  | Cause                                                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **400** | A malformed request, **including a write to a field the caller may not write**. The field name came from the caller, so echoing "you may not write this" discloses nothing they did not already supply. |
| **409** | A state conflict — e.g. a role change that would remove the last non-banned admin (`admin-role-guards.ts`).                                                                                             |
| **429** | Rate limiting (custom Hono middleware; Better Auth's native limiter is disabled — see `docs/infrastructure/framework/better-auth.md`).                                                                  |
| **500** | An internal fault. **Never** the answer to a permission lookup that failed — see below.                                                                                                                 |

### Failing closed on a lookup fault

When the `user_access` role lookup faults, `row-level-guard.ts` logs the error
and proceeds with an **empty** overlay. The caller then sees only their Better
Auth role, and a user whose access _depends_ on an overlay role is **denied**.

That is deliberate, and the source says so: a lookup fault never grants access. Logging it is what
tells an operator why a legitimately-granted user is being denied.

The same principle governs `RowPredicate`: `'unresolved'` (a row-level predicate
exists but no context was supplied) is treated by `admitsNothing` exactly like
`'empty'`. It is named separately only so the omission is visible in a plan.

---

## Testing error responses

Assert the **effect**, not the status alone:

- **401** — anonymous request to a route registered with `requireAuth`.
- **404 for a role denial** — and, in the same spec, a 200 for a caller whose
  role _is_ in the grant. Without the positive half, a 404 proves only that
  something went wrong.
- **404 for a row-level denial** — the row exists (created in the fixture) and
  is returned to an authorized caller.
- **No 403 anywhere.** A spec asserting 403 on an authorization path is
  asserting a regression.
- **Body identity** — the denial body for a non-existent id and for a forbidden
  id must be byte-identical.

---

## Related documentation

- [The dual-layer architecture](./authorization-dual-layer-architecture.md)
- [Why there is no authorization Effect service](./authorization-effect-service.md)
- [Authorization in API routes](./authorization-api-routes.md)
- [Field-level permissions](./authorization-field-level-permissions.md)
- [Error handling strategy (project-wide)](./error-handling-strategy.md)
- [Pre-launch security checklist](./pre-launch-security-checklist.md)
