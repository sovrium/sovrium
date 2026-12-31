# ADR 054: Authorization verdicts are application use-cases, one per verb, mapped by each door

**Status**: Accepted
**Date**: 2026-10-29
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-005 — authorization strategy](./005-authorization-strategy.md) · `docs/architecture/patterns/authorization-*.md` · standing rule S1 (404 for unauthorized) · `src/domain/models/app/auth/permission-evaluator-service.ts` · `src/presentation/api/tables/row-level-guard.ts` · `scripts/drift/check-row-level-door-census.ts` · `scripts/drift/check-permission-evaluator-drift.ts`

---

## Context

A permission decision is asked for at several doors: the REST routes, the batch and upsert writes, the
MCP tools, agent chat and RAG. A verdict belongs in one place, so that every verb and every door
answers alike, and so that a new door gets it by construction.

The pure parts are in the domain (`permission-evaluator-service`,
`row-level-evaluator-service`), where the operations run one sequence: admin override, effective
permissions, inheritance, open literal, allow-list, default grant, omitted operation. This decision
adds the ONE place that composes them for a verb, with its ports, and returns a verdict every door
can map.

## Decision

### D1 — One use-case per verb

`authorizeRead`, `authorizeCreate`, `authorizeUpdate`, `authorizeDelete` (and `authorizeComment`)
in `src/application/use-cases/tables/permissions/`, each
`(table, caller, row?) => Effect.Effect<Verdict, AuthorizationError, R>` with its ports declared in
`R` (the user context, the row predicate source). They compose the domain evaluators and nothing
else; no HTTP, no MCP, no chat type crosses into them.

### D2 — A typed verdict, mapped by the door

`Verdict` is a tagged union — `Allowed` (with the row predicate and the readable/writable field
sets the door must apply), `NotFound` (the anti-enumeration answer: the caller may not know the
record exists), `Forbidden` (the caller knows it exists and may not do this) — never a boolean.
Each door maps it to its transport and adds nothing to the decision:

| Door                | `NotFound`                                              | `Forbidden`                                  |
| ------------------- | ------------------------------------------------------- | -------------------------------------------- |
| REST, batch, upsert | 404 (S1)                                                | 404 or 403 per the route's existing contract |
| MCP tool            | a tool error naming no record                           | a tool error                                 |
| Agent chat / RAG    | a refusal in the turn; the row never enters the context | a refusal                                    |

### D3 — One evaluator algorithm

`hasOperationPermission(op, table, role, allTables, groups)` with per-operation hooks (delete's
admin-scoped override, comment's extras), one `forRoles(op)`, an exported operation map. The
named `hasXPermission` exports stay as thin aliases.

## How it is held

- Each door keeps its gate MODULE as a per-door adapter whose body calls the use-case and maps the
  verdict per D2. The registry `specs/tables/permissions/row-level-doors.ts` names that module.
- `Row-Level Door Census` fails a registered door whose adapter does not reach a verdict use-case.
- `check-permission-evaluator-drift.ts` holds D3's one algorithm.
- The door matrix in `specs/tables/permissions` and `specs/ai/mcp` drives every door.

## Consequences

- **Positive**: one composition per verb, so a new door gets the verdict by construction; the
  security logic is unit-testable without a Hono context.
- **Negative**: the verdict type is a contract between layers that must stay small.
- **A change here is an authorization change**: a commit never changes a door's observable answer and
  its composition together, and the door matrix runs on each.

## Alternatives considered

- **A shared presentation helper.** Keeps the decision in the adapter layer and every non-HTTP door
  (MCP, chat) still depending on presentation code — the inversion this ADR removes.
- **A boolean `can(verb)`.** Loses the NotFound/Forbidden distinction S1 depends on and the field
  sets a door must apply, so each door would recompute them — the duplication again.

---

## Amendments

### A1 (2026-10-30) — As built

- **`Verdict` carries optional field sets.** D2 has `Allowed` carry "the readable/writable field
  sets the door must apply". They are present only when the door asks for them
  (`AuthorizationCaller.fields`); absent, the door applies its own field rules.
- **The read grant is a domain judgement.** `judgeTableReadGrant`
  (`src/domain/models/app/auth/table-read-grant-service.ts`) decides the table-level read and is
  pure; `authorizeRead` and the application's `judgeTableGrant` compose it. A door judging no row
  rule asks `judgeTableGrant`, which returns a `Verdict`.
- **`hasOperationPermission` takes a `caller` object**: `(operation, table, { role, groups },
allTables)`, not D3's positional `(op, table, role, allTables, groups)`.
- **The use-cases declare no error channel.** D1's `Effect.Effect<Verdict, AuthorizationError, R>`
  became `Effect.Effect<Verdict>` where no row must be read, and
  `Effect.Effect<Verdict, never, TableRepository>` where one must.
- **The census asks for a name.** `Row-Level Door Census` counts a door that names a verdict export
  or a gate binding reaching one, and lets a door delegate by importing such a door. It fails a door
  reaching no verdict. Importing the guard for `guardForTable` alone does not count, since that
  decides nothing.
