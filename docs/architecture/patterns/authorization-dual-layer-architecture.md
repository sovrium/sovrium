# Authorization: the dual-layer architecture

The entry point for the `authorization-*.md` set. Read this first; the other six
files each take one layer or one surface and go deep.

> The permission schema is **permission-first** (`permissions.read`), and a refusal is **404,
> never 403** (standing rule **S1**). Verify any claim below against the file it names: that is
> the whole point of naming them.

---

## The two layers

Authorization in Sovrium is not one decision, it is two, made in two different
places by two different kinds of code:

|               | Identity layer                                                                           | Policy layer                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Question**  | _Who is calling, and what roles do they hold?_                                           | _May a caller holding those roles do this?_                                                                          |
| **Owner**     | Better Auth + the `user_access` overlay                                                  | Pure domain functions                                                                                                |
| **Where**     | `src/infrastructure/auth/better-auth/`, `src/presentation/api/tables/row-level-guard.ts` | `src/domain/models/app/auth/permission-evaluation.ts`, plus the `*-validation.ts` file beside each property's schema |
| **Does I/O?** | Yes — session lookup, `user_access` role lookup                                          | **Never**                                                                                                            |
| **Deep dive** | `authorization-better-auth-integration.md`                                               | `authorization-effect-service.md`                                                                                    |

The split matters because it explains the shape of the code. The policy layer is
pure and synchronous, so it is not an Effect service and must not become one
(see `authorization-effect-service.md` for why that is a deliberate decision and
not an omission). All the I/O sits in the identity layer, which resolves a
principal _once_ and hands it down.

---

## The four controls of a table read

Reading a table safely is not one control, it is four, and a surface that
applies three of them is not "mostly safe" — it is wrong:

1. **Table-level role gate** — `permissions.read`, inheritance- and group-aware.
2. **Row-level predicate** — `rowLevelPermissions.read.when`, projected to a filter.
3. **Soft-delete filter** — `deleted_at IS NULL`, unless the trash view is asked
   for, and asking for it is itself a privilege.
4. **Field-level whitelist** — `permissions.fields[].read` plus the built-in
   default rules.

`src/domain/models/app/tables/read-access-plan-service.ts` composes all four into one
`ReadAccessPlan`. Every read surface should build a plan rather than re-derive
the controls:

```ts
import {
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  readPrincipalFromSession,
} from '@/domain/models/app/tables/read-access-plan-service'

const plan = buildReadAccessPlan({
  app,
  table,
  principal: readPrincipalFromSession(session),
  policy: CANONICAL_READ_POLICY,
  rowContext, // required whenever the table declares rowLevelPermissions
})

if (!plan.allowed) return notFound(c) // 404, never 403 — S1
```

`ReadAccessPlan` carries `allowed`, `columnWhitelist`, `restrictedColumns`,
`rowPredicate` and `includeDeleted`. Two contract details that are easy to get
backwards:

- `columnWhitelist` is `undefined` when **every** column is readable — that is
  the cheap common case, not an error.
- Strip a response record with `stripRestrictedColumns(plan, record)`, never by
  filtering _to_ the whitelist. A record also carries system columns
  (`id`, `created_at`, `created_by`, …) that no field grant governs; filtering by
  the whitelist strips its `id`.

### The policy pair

A surface must state two choices **by name**; there is no default:

| Field               | Values                           | Meaning                                        |
| ------------------- | -------------------------------- | ---------------------------------------------- |
| `fieldDefaultRules` | `'apply'` / `'skip'`             | whether the built-in default field rules apply |
| `deletionScope`     | `'live-only'` / `'deleted-only'` | ordinary read vs the trash view                |

Two presets cover every current surface: `CANONICAL_READ_POLICY` (what
`GET /api/tables/:t/records` does, and the right starting point for anything
new, realtime subscriptions included) and `TRASH_READ_POLICY`.

How a field rule is matched is not a choice. On every read plan a field rule is
matched against the caller's **own** role and groups. The merged roles the guard
computes (the caller's role plus the roles `user_access` overlays onto it)
decide only whether the table may be read at all and how its row rules apply;
they never widen the field whitelist. A role a caller holds through a
per-record grant opens fields only on the row that grant names, and only on a
table listed in `auth.scopeTables`: that per-row step is `callersOfRow`
(`src/domain/models/app/tables/row-read-admission-service.ts`), applied row by
row, never across a whole table.

The choices are required arguments for the same reason the undeclared-permission
default is (below): a surface that does not answer them would answer them by
accident.

---

## One predicate, in the domain

`field-read-filter-service.ts` — the canonical field-level read predicate — is in
`src/domain/models/app/tables/`. `eslint/boundaries.config.ts` lets
`presentation-render` import `ALL_DOMAIN` but **not** `application-use-case`, so a predicate
in the domain is reachable from every layer that
legitimately needs it: the records API, SSR, the SSE/WebSocket transport and the AI chat table
tool read the one predicate, with its built-in default rules, and a client's own `?fields=`
only ever narrows its answer.

**When a boundary rule blocks an import that a surface genuinely needs, the module is usually on
the wrong side of the boundary.** Move the module; never keep a local copy.

---

## Enforcement

| Invariant                                                     | Mechanism                                                                             | Level               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------- |
| No hand-rolled permission ladder                              | `sovrium/no-inline-permission-ladder` (`eslint/authorization.config.ts`)              | **error**, `src/**` |
| No raw `permissions.fields` read outside the reviewed readers | `scripts/lib/permission-blind-spot-scans.ts`, wired into `Permission Evaluator Drift` | drift gate          |
| No `authMiddleware`-only prefix without a reviewed reason     | same file, same gate                                                                  | drift gate          |
| Every declared permission key is read somewhere               | `scripts/drift/check-permission-evaluator-drift.ts` (six surfaces)                    | drift gate          |
| Layer reach                                                   | `eslint-plugin-boundaries` (`eslint/boundaries.config.ts`)                            | **error**           |

`eslint/authorization.config.ts` has **no per-file ratchet block** and that is
deliberate: every site uses the evaluator. The only
two exemptions are exact paths — `permission-evaluation.ts` and its co-located
test, the one module whose job _is_ to compare against the rung literals.

> If a call site genuinely cannot use the evaluator, that is a signal the
> evaluator's API is wrong. Fix the API, never the allowlist.

**What a review reads**: that a read surface composes all four controls, and that it picked a
sensible policy pair. `buildReadAccessPlan` makes the right thing easy and an omission visible in
review.

---

## Related documentation

- [Better Auth integration — the identity layer](./authorization-better-auth-integration.md)
- [Why there is no authorization Effect service](./authorization-effect-service.md)
- [Field-level permissions](./authorization-field-level-permissions.md)
- [Authorization in API routes](./authorization-api-routes.md)
- [Error handling — the 401/404 split](./authorization-error-handling.md)
- [Real call sites](./authorization-implementation-examples.md)
- [ADR 005 — authorization strategy](../decisions/005-authorization-strategy.md)
- [ADR 018 — table permissions as schema config](../decisions/018-table-permissions-as-schema-config.md)
- [Pre-launch security checklist](./pre-launch-security-checklist.md)
