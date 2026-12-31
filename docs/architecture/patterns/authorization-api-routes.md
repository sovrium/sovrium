# Authorization in API routes

How a Hono route composes the controls. The controls themselves are documented
in [the dual-layer overview](./authorization-dual-layer-architecture.md); this
file is about wiring them in the right order and returning the right status.

> Verify any claim below against the file it names.

---

## `authMiddleware` is NOT a gate

This is the easiest thing to misread here, so it goes first.

```ts
app.use('/api/tables/*', authMiddleware(auth)) // EXTRACTS a session
app.use('/api/tables/*', requireAuth()) // REQUIRES one
```

`authMiddleware` (`src/presentation/api/middleware/auth.ts:150`) resolves the
Better Auth session from the request and attaches it to the context. It
**continues to the handler either way** — `c.var.session` may be `undefined`.
Registered alone, it reads like protection and provides none.

Most prefixes are registered in `src/presentation/api/middleware/api-auth-guards.ts`
and `admin-route-guards.ts`, with `requireAuth()` or an admin gate on the same
path. Where the gate is omitted, the decision belongs to the handlers: a public
form admits an anonymous submission, a link-holder's route reads her signing
cookie, a handler answers its own 401 or 404.

A prefix may be registered without a gate **only** if it has a row in
`SELF_GATED_PREFIXES` (`scripts/lib/self-gated-prefixes.ts`) naming where the
decision is taken. The `Permission Evaluator Drift` gate finds every such
registration by its shape, wherever it is written (it follows each reference to
`authMiddleware` in `src/` to the route it is registered on), and fails on:

- a prefix with neither a gate nor a row, and a row whose prefix has a gate or is gone;
- a reference it cannot follow to a route, and a session put on the context by an
  unreviewed module, so a registration is never skipped in silence;
- a gate that stands only in the chain with no sign-in (`auth ? … : …`), which
  covers nothing in the chain that has one.

> The gate holds the sentence; reviewers read every handler under the prefix before writing
> one, and name the function that refuses. `src/presentation/api/route-gate-census.test.ts`
> is the behavioural half: it sends every registered route an anonymous request and requires
> a refusal, or a row in its own list.

### Credentials that actually authenticate

The cookie (`better-auth.session_token`) and the `x-api-key` header.
`Authorization: Bearer` does not authenticate a request to the app's own API:
`API-AUTH-API-KEYS-008` pins that, and the `bearer` plugin is not registered.

---

## Check order

Order is not cosmetic — it decides what an attacker can infer.

1. **Authentication** — no session on a route that needs one → **401**.
2. **Table existence + table-level read gate**, together → **404**. Checking
   existence first and the gate second leaks the table's existence through the
   difference between the two responses.
3. **Row-level predicate** — a row the caller may not reach → **404**, identical
   to a row that does not exist.
4. **Field-level write validation** (mutations) → **400** on a field the caller
   may not write. This is a request-shape error and is _not_ an
   anti-enumeration concern: the field name came from the caller.
5. **Field-level read projection** (responses) — strip, do not fail.

---

## The read path

```ts
const session = c.var.session // authMiddleware put it here
const principal = readPrincipalFromSession(session)
const rowContext = await resolveGuardForTable(session, userRole, table, app)

const plan = buildReadAccessPlan({
  app,
  table,
  principal,
  policy: CANONICAL_READ_POLICY,
  rowContext,
})

if (!plan.allowed) return notFound(c) // 404 — S1
if (admitsNothing(plan.rowPredicate)) return c.json({ success: true, data: [] })

const columns = narrowRequestedColumns(plan, requestedFields)
// … query, then:
const data = rows.map((r) => stripRestrictedColumns(plan, r))
```

`resolveGuardForTable` returns `undefined` when the table declares no
`rowLevelPermissions` — that is correct and costs no round-trip. When the table
**does** declare them and you pass no context, the plan reports
`rowPredicate: 'unresolved'`, which `admitsNothing` treats exactly like
`'empty'`. It **fails closed**, and it is named separately so a caller that
lacks the round-trip is visible in the plan rather than silently unfiltered.

---

## The write path

The table-level gate uses the operation wrappers in
`src/domain/models/app/auth/permission-evaluator-service.ts` —
`hasCreatePermission`, `hasUpdatePermission`, `hasDeletePermission`,
`hasReadPermission`, `hasCommentPermission`, each taking
`(table, userRole, allTables?)` and each honouring `permissions.inherit`.

Use the **`*ForRoles`** variants wherever the caller may hold more than one role
(`hasReadPermissionForRoles`, `hasCreatePermissionForRoles`,
`hasUpdatePermissionForRoles`, `hasDeletePermissionForRoles`). The plain form
takes one role string and therefore cannot satisfy a `user_access` overlay role
or a `group:` grant. Passing `session.role` alone where a caller holds an
overlay is a silent denial, not an error.

Then field-level write validation
(`presentation/api/tables/field-permission-validation.ts`,
and `batch/batch-permission-helpers.ts` for batches). **Reject** a
non-writable field; never drop it silently — dropping it reports success for a
mutation that did not happen.

`comment` is its own grant (DEC-046): read access alone does **not** confer it,
and a table declaring a `permissions` block with neither a `comment` grant nor a
`comments` block is non-commentable. `hasCommentPermission` returning false maps
to **404**, so a non-commentable surface is not discoverable through the comment
endpoint.

---

## Response shape

```json
{ "success": false, "message": "Resource not found", "code": "NOT_FOUND" }
```

Status **404**. Every handler under
`src/presentation/api/tables/` uses this exact body for an
authorization denial, and that uniformity _is_ the anti-enumeration property:
a distinguishable "forbidden" body would restore the oracle the status code
removed. See [error handling](./authorization-error-handling.md).

---

## Testing requirements

An authorization spec must assert the **effect**, not only the status. A `404`
proves nothing on its own — a typo'd table name returns one too. Pin at least:

- an anonymous caller → 401 on a gated route, 404 on a role-gated resource;
- a caller whose role is _not_ in the grant → 404, and the resource still
  reachable by a caller whose role _is_;
- a field-restricted caller → the key **absent** from the response body, and
  `id` still **present** (the whitelist-vs-restricted trap);
- a `group:`-scoped grant satisfied through `groups`, not through a role string.

---

## Related documentation

- [The dual-layer architecture](./authorization-dual-layer-architecture.md)
- [Better Auth integration — how the principal is resolved](./authorization-better-auth-integration.md)
- [Field-level permissions](./authorization-field-level-permissions.md)
- [Error handling — the 401/404 split](./authorization-error-handling.md)
- [Real call sites](./authorization-implementation-examples.md)
