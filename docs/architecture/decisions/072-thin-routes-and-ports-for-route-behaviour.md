# ADR 072: Routes Are Thin; Infrastructure Behaviour Reaches a Route Only Through a Port

**Status**: Accepted
**Date**: 2026-12-05
**Decision Makers**: Architecture Review
**Related**: [ADR-034](./034-placement-architecture-one-derivable-home-per-file.md) (one derivable home per file) · [ADR-053](./053-database-as-a-scoped-layer-carrying-its-dialect.md) (the database as a scoped layer carrying its dialect) · [ADR-054](./054-authorization-verdicts-as-application-use-cases.md) (authorisation verdicts as use-cases) · [ADR-067](./067-engine-owns-data-loading-page-data-plan.md) and [ADR-068](./068-write-refresh-contract-and-engine-navigation.md) (the island read and write contracts) · DEC-1740 (email through the kernel) · `docs/architecture/layout.md` § Shapes to refuse

---

## Context

The layers hold at the import level; this record holds them at the behaviour level, for these shapes:

- **Fat routes.** A route that reads a repository directly has no use-case behind it, so a CLI
  verb or an MCP tool doing the same work would have to repeat it, its authorisation included.
- **Behaviour through the back door.** A route that reaches `infrastructure/` for behaviour
  with no port: a cache, a realtime channel, a rate limit, the auth instance.
- **Ambient environment**, **inline dialect branches**, **private parsers**,
  **a domain that reads the clock**, **untyped renderer props**, **raw island reads**
  and **vacuous domain tests**: each a shape with one known answer.

A rule with no gate is a rule the next lane does not know, so each shape gets one.

## Decision

**D1. Routes are thin.** A route reads the request, calls ONE use-case, and shapes the answer.
The target shape is `presentation/api/tables/record-template-routes.ts`: validate, then
`runHandlerEffect(c, respondWith(c, useCase(…), responseSchema))`. Repository access, authorisation
verdicts and orchestration belong to the use-case (`docs/architecture/patterns/use-case-conventions.md`
§ Thin routes).

**D2. Infrastructure behaviour reaches a route only through a port**: a `Context.Service` in
`application/ports/`, a `*-live.ts` in `infrastructure/<area>/`, provided at the composition root
and yielded by a use-case (`docs/architecture/patterns/ports-for-route-behaviour.md`). A route
may still name an infrastructure TYPE for a value it is handed as a parameter; that edge is held
with `dependency: { kind: 'type' }`.

**D3. An allowance comment is mechanically true.** A boundaries allowance described as type-only
sits under `dependency: { kind: 'type' }`; `Type-Only Allowance Truth` fails otherwise.

**D4. Every refused shape has a gate, a binding line and one doc**, in that order
(`docs/architecture/patterns/harness-context.md` §2). The table is
`docs/architecture/layout.md` § Shapes to refuse, pointed to from `.claude/rules/layout.md`; a
shape whose gate is not live yet is listed there as "gate pending" and binds by that prose until
it lands. A gate that lands on a tree with existing sites lands FROZEN (its sites in
`eslint-suppressions.json`, generated, never hand-edited, or in a drain-only baseline) and the
lane that drains it lowers the baseline in its last commit.

## Rationale

A port is the only seam that survives a second implementation: a shared image-variant cache for a
multi-server deployment, a remote rate limiter, a test double. A function passed down five calls
is a port with no name, and every new caller must remember it. A thin route makes the use-case
the one place a behaviour lives, so the HTTP door, the CLI, MCP and automations share it, and
authorisation happens once (ADR-054).

Gates before prose, because prose does not fail a build.

## Consequences

- `sovrium/no-email-regex`, `sovrium/no-ambient-env`, `sovrium/no-repository-in-route` and
  `sovrium/no-domain-clock` hold at a zero baseline; `sovrium/no-island-read-fetch`,
  `sovrium/no-record-cast-in-render`, `sovrium/no-inline-dialect-branch` and
  `sovrium/prefer-kernel-parse` hold against a shrink-only baseline;
  `Kernel Duplicate Names` and `Type-Only Allowance Truth` are drift checks. Contracts in
  `docs/architecture/quality-gates.md`.
- The `openapi/` → `infrastructure-auth` edge is a type-kind rule; the seed models may
  reach the kernel (for `isValidEmail`).
- Request code reads `requestEnv(c)`. Storage, realtime and AI reach a route behind ports
  (`UploadSpools`, `UploadLedger`, `RealtimeChannels`, `PersonAiRateLimiter`, with `AgentGuard`,
  `ImageVariantCache`, `ImageTransformService`, `LiveConnections`, `OnlinePeople` and
  `SigningSessionSeal`): those areas are refused to every route, by value and by type.

**Costs.** More files per feature (a port, a live, a use-case where a route reached directly);
frozen baselines that must be pruned as lanes drain them; a rule that misreads a site is a defect
in the rule, owned by the toolchain, never a suppression.

## Alternatives

- **Prose only, in the agent prompts.** Rejected: prose does not fail a build. The prompts get a
  pointer to the table, not the rules.
- **One big ratchet over all shapes.** Rejected: a shape-specific message naming the fix and the
  doc is what lets the next lane act without reading this record.
- **Narrow the boundaries allowances now.** Rejected for stage A: the `aiAccess` removal rewrites
  the MCP and agents routes in the same weeks; the narrowing lands on that tree, measured again.
