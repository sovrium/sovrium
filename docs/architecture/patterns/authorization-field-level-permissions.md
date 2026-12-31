# Field-level permissions

> Verify any claim below against the file it names.

---

## The real schema shape: permission-first

Defined in `src/domain/models/app/tables/permissions.ts`. The outer keys are
**operations**, not roles, and each value is one of three forms:

```yaml
permissions:
  read: all # everyone, session or not
  comment: authenticated # any signed-in caller
  create: ['admin', 'editor'] # named roles
  update: ['admin', 'editor']
  delete: ['admin']
  fields: # an ARRAY, not an object
    - field: salary
      read: ['admin', 'hr']
      write: ['admin']
    - field: department
      read: all
      write: ['admin']
```

Three things worth stating flatly:

- **`fields` is a `Schema.Array` of structs**, each carrying its own `field`
  name — not a record keyed by field name.
- **Values are `'all' | 'authenticated' | string[]`**, never booleans. A role
  array entry may also be `group:<name>`.
- There is **no `restore` and no `permanentDelete` operation**. Restore shares
  the `delete` grant (both directions through one door, so they cannot drift
  apart); permanent delete is admin-only on every table and is not configurable.

### The gating rule for the table as a whole

From the schema's own annotation, and it is easy to get backwards:

> Declaring **ANY** operation (`read`, `create`, `update`, `delete`, `comment`)
> turns the table into a **gated** one: every operation you then leave out is
> denied to non-admins. A table with no `permissions` block — or a block that
> only sets `fields`, `inherit` or `override` — declares no operation and stays
> open to every non-`viewer` role.

That last clause is why `permissions: { inherit: 'parent' }` must not read as
ungated, and why `omittedOperationIsOpen` exists in
`src/domain/models/app/auth/permission-evaluator-service.ts`.

`inherit` names a parent table and `override` replaces single operations taken
from it. `getEffectivePermissions`
(`src/domain/models/app/auth/permission-inheritance-service.ts`) resolves both
before any evaluator judges a caller: for each operation the override wins, then
the table's own rule, then the parent's. A cycle, or a parent that does not
exist, is refused when the config is read.

---

## The canonical read predicate

`src/domain/models/app/tables/field-read-filter-service.ts`. **This is the single source of
truth for field-level read access.** It is domain logic, not application logic — see
`authorization-dual-layer-architecture.md` for why that matters.

```ts
export function isFieldReadableByCaller(
  app: App,
  tableName: string,
  caller: PermissionCaller, // { role?, groups? }
  fieldName: string
): boolean
```

Precedence, in order:

1. **Admin-equivalent roles** (the app's resolved top role + built-in `admin`)
   bypass every field-level read restriction.
2. **System fields** are always readable: `id`, `created_at`, `updated_at`,
   `created_by`, `updated_by`, `deleted_by`, `deleted_at`.
3. When the table declares `permissions.fields`, an entry carrying a `read`
   decides. A **missing** entry, or one without `read`, inherits the table-level
   permission and is readable — the field grant is a _restriction_, so an
   undeclared one restricts nothing (`OPEN_WHEN_UNDECLARED`).
4. Otherwise the **built-in default rules** apply (below).
5. A field absent from `table.fields` is readable — existence is a separate
   concern, validated by whichever caller needs a 400.

### Why there are two entry points

`isFieldReadableByRole(app, tableName, userRole, fieldName)` is the role-only
form; `isFieldReadableByCaller` is the group-aware one, and it is what the
composed read plan uses.

The distinction is load-bearing. A field grant may name a group
(`read: ['group:finance']`), and `evaluatePermission` matches such an entry
against `caller.groups`, **not** against the role string — so the role-only form
cannot satisfy a group grant at all. Carrying the **caller** gives every surface, the records API
and the realtime transport alike, the one documented mechanism.

---

## The built-in default rules

These apply **only** when the table declares no `permissions.fields` at all. An
explicit grant always wins. They key off the built-in role names and are inert
for every other role.

| Role          | Rule                                                                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `viewer`      | Sees only fields named `name` or `title`, or of type `single-line-text` **and** so named. Field types `email`, `phone-number`, `currency` are always excluded. |
| `member`      | A field named `salary` of type `currency` is excluded. Nothing else.                                                                                           |
| anything else | No default restriction.                                                                                                                                        |

They look arbitrary because they are conventions, not policy — but they are
**pinned by specs**, and every surface applies them: the records API, SSE, SSR and the AI chat
tool.

---

## Applying a plan to a response

Field-level read is control **4 of 4**; get it from the composed plan rather
than calling the predicate per field:

```ts
const plan = buildReadAccessPlan({
  app,
  table,
  principal,
  policy: CANONICAL_READ_POLICY,
  rowContext,
})

// SELECT list  — narrows a caller request, never widens it
const columns = narrowRequestedColumns(plan, requestedFields)

// Response     — strip by restrictedColumns, NOT by whitelist
const safe = records.map((r) => stripRestrictedColumns(plan, r))
```

Two rules it holds:

- **A caller-supplied `?fields=` only ever NARROWS.** `narrowRequestedColumns` intersects it with
  the server whitelist; leaving the parameter out gives the whitelist, never every column.
- **Never filter a record _to_ the whitelist.** A whitelist is a SELECT list
  over declared fields; a response record also carries system columns that no
  field grant governs. Filtering by the whitelist strips the record's `id`.
  `restrictedColumns` is carried alongside precisely so nobody inverts one to
  get the other.

### Read access and its oracles

Every surface that exposes a field's values — the record response **and the
query parameters that can infer them** — must agree. A caller who cannot see
`notes` must not be able to enumerate its distinct values via `?groupBy=notes`
or an aggregate. This is why `isFieldReadableByRole` is consulted by the
validation rules (`application/use-cases/tables/field-rules.ts`,
`presentation/api/runtime/field-permission-validator.ts`) and not only by the
response filter.

---

## Write permissions

`permissions.fields[].write` is evaluated by `forbiddenWriteFields` in
`src/domain/models/app/tables/field-write-permission-service.ts`, which returns
the fields of a write the caller (role and groups) may not write: a field she
may not read is writable only through an explicit `write` grant, and an
admin-equivalent role bypasses the check. The API reaches it through
`validateFieldWritePermissions`
(`presentation/api/runtime/field-permission-validator.ts`), including the batch
path in `presentation/api/tables/batch-permission-helpers.ts`.

A write to a field the caller may not write is **rejected**, not silently
dropped — silently dropping it reports success for a mutation that did not
happen.

---

## Enforcement

- **`sovrium/no-inline-permission-ladder`** — `'error'` across `src/**`.
- **The field-level blind-spot scan** — `scripts/lib/permission-blind-spot-scans.ts`,
  wired into the `Permission Evaluator Drift` gate. It is a **shape** rule, not a
  key census: the six key-census surfaces scan
  `permission-value` members, and `TablePermissionsSchema.fields` is an array of
  **structs** rather than a ladder. The scan therefore asserts that **nobody outside the
  canonical modules reads `table.permissions.fields` at all**.

---

## Related documentation

- [The dual-layer architecture](./authorization-dual-layer-architecture.md)
- [Why there is no authorization Effect service](./authorization-effect-service.md)
- [Authorization in API routes](./authorization-api-routes.md)
- [Error handling — the 401/404 split](./authorization-error-handling.md)
- [ADR 018 — table permissions as schema config](../decisions/018-table-permissions-as-schema-config.md)
