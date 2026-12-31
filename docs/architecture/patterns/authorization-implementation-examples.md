# Authorization: the real call sites

> This is a **map**, not a set of examples: a map degrades visibly (a path stops existing)
> instead of silently.

Verify before trusting. This is a snapshot, not a gate:

```bash
grep -rn "buildReadAccessPlan\|evaluatePermission\|isFieldReadableByCaller" \
  --include='*.ts' --exclude=generated-css-assets.generated.ts src/
```

---

## Layer 0 — the evaluator

| File                                                  | Role                                                                                                                                                                                                                          |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/domain/models/app/auth/permission-evaluation.ts` | **THE** evaluator. `evaluatePermission`, `evaluatePermissionForRoles`, the `UndeclaredPolicy` / `AdminOverride` constants, `permits`, `classifyPermissionRung`. The only module allowed to compare against the rung literals. |
| `src/domain/models/app/auth/permissions.ts`           | The `PermissionValue` schema and `checkPermissionWithAdminOverride`.                                                                                                                                                          |

## Layer 1 — table-operation wrappers

`src/domain/models/app/auth/permission-evaluator-service.ts` — `hasReadPermission`,
`hasCreatePermission`, `hasUpdatePermission`, `hasDeletePermission`,
`hasCommentPermission`, each `(table, userRole, allTables?)` and each honouring
`permissions.inherit`; plus the group-aware `hasReadPermissionForRoles`,
`hasCreatePermissionForRoles`, `hasUpdatePermissionForRoles`,
`hasDeletePermissionForRoles`, and `resolveInheritedPermissions`.

**Every table door asks the `ForRoles` variants**, over one effective-roles set:
`tableEffectiveRoles` (`src/application/use-cases/tables/user-groups.ts`) — the
account role, a `group:<name>` role per membership and, on a table with
`rowLevelPermissions`, the caller's assignment roles, resolved for each request
and never cached. The viewer rule lives in one place, `writingRoles` in the same
evaluator file: a `viewer` account writes as a viewer only, whatever groups she
holds. The `ForRoles` variants call the single-role `has*Permission` functions
once per role, most-permissive-wins.

Server-rendered reads take the same path: a page component reads rows through
`readRowsForCaller` (`src/presentation/render/resolve/record-read-gate.ts`), and
the caller's view of a table is stamped from the table API's own programs
(`readTableAsCaller`, `src/presentation/render/resolve/caller-table-stamp.ts`).

## Layer 2 — field-level read

`src/domain/models/app/tables/field-read-filter-service.ts` — `isFieldReadableByRole`,
`isFieldReadableByCaller` (group-aware; the one the plan uses),
`filterReadableFields`. See
[the dual-layer overview](./authorization-dual-layer-architecture.md) for why it lives in the domain.

## Layer 3 — the composed read plan

`src/domain/models/app/tables/read-access-plan-service.ts` — `buildReadAccessPlan`,
`readPrincipalFromSession`, the three policy presets,
`narrowRequestedColumns`, `stripRestrictedColumns`, `admitsNothing`,
`projectRowReadPredicate`, `resolveColumnWhitelist`.

## Layer 4 — identity resolution (the only I/O)

`src/presentation/api/tables/row-level-guard.ts` —
`resolveGuardForTable`, `buildRowLevelGuardContext`, `passesTableRoleGate`, and
the two 404 emitters at lines 317 and 325.
`src/presentation/api/middleware/auth.ts:150` — `authMiddleware` (**extracts**;
does not gate).

---

## Who builds a read plan

| Surface                       | File                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------- |
| SSR page data sources         | `src/presentation/render/resolve/data-source-resolver.ts`                     |
| SSR select-option sources     | `src/presentation/render/resolve/select-option-source-resolver.ts`            |
| SSE / WebSocket subscriptions | `src/presentation/api/tables/subscribe-handlers.ts` (`CANONICAL_READ_POLICY`) |
| AI chat table tool            | `src/presentation/api/agents/chat-table-projection.ts`                        |
| Command palette search        | `src/application/use-cases/search/command-search.ts`                          |

That is the list to extend — and the list to check first when a
read surface behaves differently from `GET /api/tables/:t/records`.

## Who evaluates a permission directly

Sites where the ladder is the whole decision and there is no plan to build:

| File                                                               | Surface                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `src/application/use-cases/tables/table-operations.ts`             | table listing + `GET /permissions`                                                                            |
| `src/presentation/api/buckets/routes.ts`, `buckets/signed-urls.ts` | bucket read/upload/sign — the three-way default split (`grantWhenUndeclared` vs `ADMIN_ONLY_WHEN_UNDECLARED`) |
| `src/presentation/api/agents/agent-trigger-guard.ts`               | agent trigger                                                                                                 |
| `src/presentation/api/agents/chat-automation-flow.ts`              | chat-triggerable automations (`OPEN_WHEN_UNDECLARED`)                                                         |
| `src/application/use-cases/admin/form-submissions-csv.ts`          | admin submissions CSV export — blanks each field the caller's role may not read (`OPEN_WHEN_UNDECLARED`)      |
| `src/domain/models/app/forms/form-access-flow.ts`                  | form `access.require` (`'no-admin-override'` — a form gate hides it from an admin too)                        |
| `src/domain/models/app/agents/rag-knowledge-access.ts`             | RAG knowledge ingest                                                                                          |
| `src/domain/models/app/agents/knowledge-validation.ts`             | agent knowledge config validation                                                                             |
| `src/domain/models/app/agents/ai-chat-context.ts`                  | renders write-access level into AI context prose                                                              |

## Who validates a field WRITE

One rule, in `src/domain/models/app/tables/field-write-permission-service.ts`
(`forbiddenWriteFields`), read through `hiddenWriteNames`
(`field-name-write-validation.ts`) wherever a refused name must not be disclosed.
Every write door asks it and none reads the block itself: the record mutation path
(`src/application/use-cases/tables/field-rules.ts`), the records API
(`src/presentation/api/runtime/field-permission-validator.ts`,
`src/presentation/api/tables/batch-permission-helpers.ts`) and the MCP write tools
(`src/presentation/api/mcp/caller-authority.ts`).

---

## Enforcement of this map

`scripts/lib/permission-blind-spot-scans.ts` holds `FIELD_BLOCK_READERS`: the
short, per-entry-justified list of files permitted to read a
`permissions.fields` block directly. It is deliberately a list with a **reason
each**, not a directory glob: two of its three categories are not read-path code at all.

Adding a file to that map is the reviewable moment. If a new surface needs a
raw read of the block, that is the signal it should be building a plan instead.
The check also fails on a file of that map that no longer reads the block: its row
would excuse the next read somebody adds there.

---

## Related documentation

- [The dual-layer architecture](./authorization-dual-layer-architecture.md)
- [Why there is no authorization Effect service](./authorization-effect-service.md)
- [Field-level permissions](./authorization-field-level-permissions.md)
- [Authorization in API routes](./authorization-api-routes.md)
- [Error handling — the 401/404 split](./authorization-error-handling.md)
- [ADR 005 — authorization strategy](../decisions/005-authorization-strategy.md)
- [ADR 018 — table permissions as schema config](../decisions/018-table-permissions-as-schema-config.md)
