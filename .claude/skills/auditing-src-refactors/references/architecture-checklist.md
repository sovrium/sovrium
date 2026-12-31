# Architecture checklist

What to check in every audited `src/` file, and how to report it. The authorities are the configs
and the architecture docs named in each section: read the rule off them, not off this file, when the
two disagree.

**Contents:** 1. Layer boundaries (blocking) · 2. Validation: Effect Schema only · 3. Functional style (domain and application) · 4. Effect conventions · 5. Size and complexity limits · 6. Dynamic imports · 7. Framework bypasses (auth) · 8. Tech-stack practice · 9. Duplication · 10. Unit-test value · 11. Shapes to refuse · 12. Rules on record writes · 13. Dead options, keys and exports

## 1. Layer boundaries (blocking)

```
Presentation (src/presentation/)  → may import application/, domain/
Application  (src/application/)   → may import domain/
Domain       (src/domain/)        → imports no other layer; pure functions, types, schemas only
Infrastructure (src/infrastructure/) → may import domain/
```

`src/domain/models/api/` (the wire contracts) sits in the domain because three layers consume it; any
layer may import it. Application code must not reach infrastructure for **behaviour**: naming an
infrastructure Layer at a composition seam, error types, logging and pure utilities are allowed.

Violations, by layer:

| Layer | Violation | Severity |
| --- | --- | --- |
| Domain | an import from `@/application/`, `@/infrastructure/` or `@/presentation/`; a side effect (`console.*`, `fetch`, database, file I/O); an Effect service doing I/O; a React component or hook | Critical |
| Application | holding or calling an infrastructure handle (declare a port under `src/application/ports/` and inject the Live layer at the composition root); an import from `@/presentation/`; direct database access | Critical |
| Infrastructure | an import from `@/application/` or `@/presentation/` | Critical |
| Presentation | a direct `@/infrastructure/` import for behaviour; business logic that belongs in domain or application | High |

Enforcement: `eslint-plugin-boundaries` (`eslint/boundaries.config.ts`, by directory) and
`no-restricted-imports` (`eslint/infrastructure.config.ts`, by exact specifier). Never propose
widening `APPLICATION_INFRASTRUCTURE_ALLOWLIST`: add a port. Quick greps, run from the worktree:

```bash
grep -rn "from '@/infrastructure" src/presentation/ src/application/
grep -rn "from '@/application\|from '@/presentation" src/domain/ src/infrastructure/
grep -rn "from '@/presentation" src/application/
```

`bun run lint` on the touched files is the verdict; the greps only find candidates. Report format:

```markdown
#### Layer violation: application holds an infrastructure handle
**File**: `src/application/use-cases/<slug>/<name>.ts:<line>`
**Import**: `import { <Name>Live } from '@/infrastructure/...'`
**Breaks**: application reaches infrastructure for behaviour (`docs/architecture/layer-based-architecture.md`)
**Fix**: declare `<Name>` under `src/application/ports/repositories/<slug>/`, inject `<Name>Live` at the composition root
**Rule**: `boundaries/element-types`
```

## 2. Validation: Effect Schema only

Effect Schema (`effect/Schema`) is the only validation library in `src/`: domain models, the
`src/domain/models/api/` wire contracts, application and infrastructure validation alike. Zod was
removed on 2026-09-03; `zod` and `@hono/zod-validator` are banned by `eslint/infrastructure.config.ts`
(routes validate through `effectValidator`), and `@hono/zod-openapi` survives only as the OpenAPI
document generator inside `src/presentation/api/openapi/`. **A refactor that reintroduces Zod, or a
"dual-schema" split, is Critical.**

- Domain models (`src/domain/models/app/` and siblings): decoded values, branded types.
- Wire contracts (`src/domain/models/api/<slug>/`): JSON-serialisable shapes (ISO 8601 strings for
  dates), rendered into OpenAPI; they carry no Effect programs (the `Effect` runtime is banned there
  except in the one bridge module the config names).
- A file that moved: `bun run scripts/drift/check-path-references.ts --suggest` answers "where did it
  go?".

## 3. Functional style (domain and application)

`eslint-plugin-functional` runs in the domain and application layers only; the imperative zones
(infrastructure, CLI, API routes, islands) are listed in `IMPERATIVE_ZONES`
(`eslint/infrastructure.config.ts`). In the functional zones:

- no `array.push()` or other mutation: `[...array, item]`, `map`, `filter`, `reduce`;
- no `for` or `while`;
- pure functions, explicit effects.

A reduce that spreads its accumulator is quadratic on large input: benchmark a parser of external
text at its size cap before approving one.

## 4. Effect conventions

Contract: `docs/architecture/patterns/effect-conventions.md`; enforced by the `sovrium/*` rules in
`eslint/effect-invariants.config.ts`, `Effect Runtime Drift`, `Effect Span Census` and
`tsconfig.tsgo.json`.

| Rule | Finding |
| --- | --- |
| E1 | a use-case that `provide`s a Live layer or `run`s; its `R` undeclared |
| E2 | a rejecting thunk behind `Effect.promise`; an `Effect.promise` with no `@total` tag or `// effect-promise: total -- <reason>` line |
| E3 | a resource with `start()`/`stop()`, or a root `runFork` for cleanup, instead of `Layer.effect` + `Effect.acquireRelease` (there is no `Layer.scoped` in Effect 4); a `try/finally` around a failing `yield*` (it never runs) |
| E4 | a cast on the E or R channel |
| E5 | a route error that reaches the client without `sanitizeError` (`runEffect`, `toErrorResponse`); a bare `c.json({ error })` |
| E6 | a swallowed failure with no `Effect.tapCause` before it and no written reason; a network egress without `withFetchTimeout` |

Also idiomatic, Medium when missed: `Effect.gen` for workflows, `pipe` over nested calls, typed errors,
`Effect.DateTime` for dates.

## 5. Size and complexity limits

Authority: `eslint/size-limits.config.ts`; guidance `docs/infrastructure/quality/eslint.md`.

| Scope | Limits |
| --- | --- |
| Default | 400 lines per file, 50 per function, complexity 10, depth 4, 4 params, 20 statements |
| React under `src/presentation/render/**` and `src/presentation/design/**` | 300 lines per file (ERROR), 60 per function |
| Islands (`*-island.tsx`) | 250 lines (`eslint/ecoconception.config.ts`) |
| `**/*.config.ts`, `src/domain/models/{app,api}/**` | 800 lines (the latter via the layout law's `ceilingFor`); function and statement limits off there and under `**/types/**` |

Temporary overrides name this agent as the owner of the split: read the override block in the config
for the current set rather than any list in prose, since it shrinks as splits land.
`src/templates/**` holds no `.ts` at all (config-only data, ignored by ESLint); a `.ts` there is a
`Layout Drift` finding, not a size question.

Fix by extracting functions, splitting modules into kebab-named siblings in the same directory (a split
is not a relocation), or breaking a component apart. Severity: Critical at an ERROR-level limit, High
at a WARN-level one.

**Before splitting a file**, three things a split changes without touching the logic:

- **Suppressed code stays where it is.** `eslint-suppressions.json` counts violations per file path, so
  a suppressed violation that moves to a new file reads as a new one there, and a row is never added.
  Move the code around it, or fix the violation as part of the move.
- **A helper that becomes an export of a use-case file needs its own span.** `Effect Span Census` fails
  every Effect-returning export under `src/application/use-cases/` that opens none, with no exemption
  list. Move the helper together with its only caller so it stays private, or give it a span.
- **Prove a pure move half by half.** `git diff` shows one large deletion and one large addition. Compare
  the part that stayed with the same lines of `git show HEAD:<file>`, then the part that moved, allowing
  only the added `export` keywords. Two empty diffs prove more than a green test run.

## 6. Dynamic imports

`await import('x')` costs an async resolution per call. It is right only when the module is chosen at
runtime (driver selection), genuinely lazy (a rarely used, expensive module, or a lazy island), or a
test needs a fresh import. Otherwise a top-level static import replaces it.

```bash
grep -rn "await import(" src/ --include="*.ts" --include="*.tsx"
```

Review each hit; an island reached by `import()` on purpose stays lazy (a static edge to it turns it
into an eager facade).

## 7. Framework bypasses (auth)

In `src/infrastructure/` and `src/presentation/`, code that re-implements what Better Auth already
does. Reference: `docs/infrastructure/framework/better-auth.md`.

| Pattern | Signature | Severity |
| --- | --- | --- |
| A custom endpoint duplicating a Better Auth method | a Hono route under `/api/auth/*` that deletes and recreates sessions, mints a token with `crypto.randomUUID()`, sets the session cookie by hand (e.g. a hand-rolled stop-impersonation instead of `auth.api.stopImpersonation()`) | Critical |
| Session management outside Better Auth | direct writes to the sessions table, manual auth-cookie manipulation | Critical |
| A re-implemented auth feature | custom impersonation, session refresh, password hashing or 2FA where a Better Auth API or plugin exists | High |

```bash
grep -rn "delete(sessions)\|insert(sessions)" src/
grep -rn "crypto.randomUUID()" src/infrastructure/auth/
```

## 8. Tech-stack practice

Check each file against the `docs/infrastructure/` page of what it uses, and cite the section:

- **Effect, Hono, Better Auth** (`framework/`): `Effect.gen`, error handling, service injection,
  middleware and routing, session handling and CSRF.
- **Drizzle** (`database/drizzle.md`): parameter binding, transactions run through Effect, query shape.
- **UI** (`ui/*.md`): React 19 with manual memoization (the React Compiler is not in the build), shadcn
  anatomy over Base UI, TanStack Query keys and cache setup, TanStack Table's explicit feature registry,
  utility-first Tailwind.
- **TypeScript and Bun** (`language/typescript.md`, `runtime/bun.md`): strict mode, inference over
  annotation, branded types, Bun APIs.
- **Testing** (`testing/`): Bun test for units, F.I.R.S.T.

Framework-critical breaches (improper Effect error handling, missing CSRF) are Critical.

## 9. Duplication

- Same logic in several files or layers; repeated validation, transformation or formatting; copied
  blocks.
- Pick the abstraction level the use count justifies: two call sites rarely earn a new module.
- The shared home is the one the layout law gives (`check-layout.ts --explain`): a kernel topic, the
  property directory that owns the rule, a port. Never a `utils`, `shared` or `helpers` folder.
- Write paths are a known hotspot: a batch path that re-implements a single-row clause builder tends
  to drop a branch the original has. Check create, update **and** batch together (§12).

## 10. Unit-test value

Scope: co-located `src/**/*.test.ts` only; `specs/` is out of scope.

- Unit tests belong to domain schemas and models, and to pure infrastructure utilities (ADR-010).
  Presentation components and application use-cases are covered by E2E, not unit tests.
- Flag overlapping cases, tests that assert nothing new, and tests that break F.I.R.S.T (fast,
  isolated, repeatable, self-validating, timely).
- Never `mock.module()` an application module; the one exception is the database barrel through
  `mockDatabaseBarrel(overrides)`. Use dependency injection.
- Removing a test needs a coverage argument; when you cannot make it, ask.

## 11. Shapes to refuse

The architecture audit's rules (ADR-072), one item per row of the table in
`docs/architecture/layout.md` § Shapes to refuse, in its order: 14 rows. That table and the doc each
row names are the authority; the exact contract of each gate is in
`docs/architecture/quality-gates.md`. Three kinds of gate:

- **Zero baseline** (and a drain-only baseline now **empty**): no site is left and none may be
  added; a hit is a new site.
- **Frozen**: fails on a NEW site only; the existing sites sit in `eslint-suppressions.json`, which
  only shrinks. A green lint does not mean zero sites.
- **Boundaries and drift checks** with no baseline: any hit is red.

Count every row the scope reaches, before and after, even at zero: a lint rule with
`rg -c '"sovrium/<rule>"' eslint-suppressions.json` (frozen) or the rule run over the scope; a drift
check with `bun run scripts/drift/<check>.ts --list`. Report them in the template's **Shapes to
refuse** section. A site you drain is banked with `bun run lint:prune-suppressions` (lint) or the
check's `--update-baseline` (drift); never add a suppression or a baseline row, by hand or otherwise:
a new site is a finding.

- [ ] **1. Email through the kernel.** Look for: a private email regex, validator or finder. Fix:
      `isValidEmail`, `isBareMailbox`, `findEmailAddresses`. Gate: `sovrium/no-email-regex` (zero
      baseline; allowances by file, each with its reason, in `eslint/architecture-shapes.config.ts`).
      Doc: `patterns/kernel-parsers.md` § Email.
- [ ] **2. One kernel helper per name.** Look for: a second kernel helper under a name another topic
      already exports. Fix: import the one helper from its topic; rename one when they mean different
      things. Gate: drift `Kernel Duplicate Names` (drain-only baseline, empty:
      `scripts/drift/check-kernel-duplicate-names.ts --list`). It misses one logic under two names and
      a private copy outside the kernel: look for those by eye. Doc: `patterns/kernel-parsers.md`.
- [ ] **3. Untrusted JSON and URLs through the kernel parsers.** Look for: `try { JSON.parse(…) }` or
      `try { new URL(…) }`, nested callbacks included. Fix: the kernel parsers
      (`@/domain/kernel/format/json-text`, `parseUrl` / `decodeSegment` from
      `@/domain/kernel/url/parse-url`). Gate: `sovrium/prefer-kernel-parse` (frozen; the parser
      modules themselves are the allowances). It misses a parse outside a `try` (it throws to its
      caller) and `URL.parse` / `URL.canParse`. Doc: `patterns/kernel-parsers.md`.
- [ ] **4. One `canonicalJson`.** Look for: a second `canonicalJson` anywhere in `src/` (exported or
      private, any depth). Fix: import it from `kernel/format/canonical-json.ts`; a wrong output is
      fixed there, after proving byte-equivalence for the hashing callers. Gate: drift
      `Canonical JSON Single Definition` (drain-only baseline, empty:
      `scripts/drift/check-canonical-json-definition.ts --list`). It misses the same logic under
      another name. Doc: `patterns/kernel-parsers.md`.
- [ ] **5. No clock in the domain.** Look for: `new Date()` / `Date.now()` under `src/domain/`. Fix:
      "now" as a parameter, from `serverNow(env)`. Gate: `sovrium/no-domain-clock` (zero baseline;
      `process-env/dev-clock.ts` is the one allowed reader). Doc: `patterns/domain-clock.md`.
- [ ] **6. No hand-written read `fetch` in an island.** Look for: a read `fetch(` in an island
      outside `islands/runtime/` (the transport). Fix: `usePlannedQuery`, or the server-drawn props
      (L2). Gate: `sovrium/no-island-read-fetch` (frozen; writes are not its business). The cases
      kept bespoke by design are listed in `islands-data-fetching.md`: one of those is not a finding.
      Doc: `patterns/islands-data-fetching.md` § Hand-written fetch.
- [ ] **7. No record cast in render.** Look for: `as Record<string, unknown>` in
      `src/presentation/render/`. Fix: the decoded schema type (`ComponentRenderer<'x'>`, a
      `'key' in component` narrowing, `isRecord`, `componentFields` / `keyOf`). Gate:
      `sovrium/no-record-cast-in-render` (frozen). It misses `Record<string, any>`, a named alias and
      an annotation: grep for those too. Doc: `claude-md/coding-standards.md` § Decoded config props.
- [ ] **8. No inline dialect branch in a `table-queries/` builder.** Look for:
      `dialect.kind === 'sqlite'`, a `case` on an engine name, under
      `src/infrastructure/database/table-queries/`. Fix: a `dialect.sql` (`DialectSqlStrategy`) method,
      or `dialect.sql.byEngine({ postgres, sqlite })`, never reported. Same blind spots as row 9. Gate:
      `sovrium/no-inline-dialect-branch` (frozen there: count with
      `rg -c '"sovrium/no-inline-dialect-branch"' eslint-suppressions.json`, every entry of which is a
      `table-queries/` file while the repository row stays at zero). Doc:
      `patterns/database-access-strategy.md` § The dialect seam.
- [ ] **9. No inline dialect branch in a repository.** Look for: `dialect.kind === 'sqlite'`, a
      `case` on an engine name. Fix: a `dialect.sql` (`DialectSqlStrategy`) method, or
      `dialect.sql.byEngine({ postgres, sqlite })`: `byEngine` IS the seam, never report it. Gate:
      `sovrium/no-inline-dialect-branch` (zero baseline on `repositories/**`; row 8 is its frozen
      half). It misses a lookup keyed by the engine (`TABLES[dialect.kind]`): report those by eye. Doc:
      `patterns/database-access-strategy.md` § The dialect seam.
- [ ] **10. Domain tests with substance.** Look for: a `src/domain` unit test with fewer than two
      assertions. Fix: assert the behaviour (accepted and refused inputs, each branch, the edge a
      caller relies on); never pad with a second assertion of the same fact. Gate: drift
      `Domain Test Substance` (drain-only baseline, empty:
      `scripts/drift/check-domain-test-substance.ts --list`). It does not judge what one assertion
      asserts: §10 does. Doc: `quality-gates.md`.
- [ ] **11. A "type-only" comment is true.** Look for: a boundaries comment saying "type-only" over a
      value allowance. Fix: `dependency: { kind: 'type' }`, or name the value sites. Gate: drift
      `Type-Only Allowance Truth`. The file is `eslint/boundaries.config.ts`, so the fix is a routed
      recommendation to `repo-toolchain-architect`. Doc: `quality-gates.md`.
- [ ] **12. No ambient env.** Look for: `process.env` / `Bun.env` in application, domain, api or
      render (a `process.env` default parameter included). Fix: `yield* ProcessEnv` / `ServerEnv`, or
      a parameter; request code reads `requestEnv(c)`. Gate: `sovrium/no-ambient-env` (zero baseline;
      the two env services are its allowances). Doc: `claude-md/how-to-change.md` §8.
- [ ] **13. No repository in a route.** Look for: `yield* <X>Repository` in a route (or `.use`,
      `Effect.service`, `Effect.flatMap` of the tag). Fix: one use-case, run by `runHandlerEffect` +
      `respondWith`. Gate: `sovrium/no-repository-in-route` over `src/presentation/api/**` (zero
      baseline; `Effect.provideService(Tag, live)` is composition and is not reported). A helper
      under `api/runtime/` may not import a use-case. Doc: `patterns/use-case-conventions.md`
      § Thin routes.
- [ ] **14. No infrastructure behaviour in a route.** Look for: a value import from
      `@/infrastructure/` for behaviour in a route. Fix: a port (`Context.Service`) yielded by a
      use-case; a live connection reads its realtime ports through `requestRealtime(c)`. Gate:
      boundaries (`eslint/boundaries.config.ts`): `infrastructure-auth` by `kind: 'type'` for routes
      and `api/middleware/` (no value site left); storage, realtime and AI refused for every route, by
      value and by type (no site left, nothing re-allowed). The one value reach is the composition
      root `compose-api-routes.ts`, its own element type: not a finding. Doc:
      `patterns/ports-for-route-behaviour.md`.

Severity: a new site of any row is **High** (Critical when it is a layer break: an infrastructure
value import in a route, a repository in a route); an existing frozen site found in Phase 1.2 is a
**Medium** drain recommendation.

## 12. Rules on record writes

A new check, stamp or normalisation on a record write has to hold on every way in: single create and
update, batch, upsert, import, hosted form, MCP tool, AI chat, signature, automation step and the
`seed` command. On a road it misses, the write goes through and nothing reports it.

**Find the roads by their callers, never from a docstring that says "every write path".** There are
three families, and a search for one does not show the others:

| Search for the callers of | Who comes in there |
| --- | --- |
| `*WithSideEffects` (`record-write-roads.ts`, `record-batch-orchestration.ts`, `record-restore-orchestration.ts`, all in `src/application/use-cases/tables/`) | the records API, import, hosted forms, MCP, AI chat, signatures, the spreadsheet |
| `createRecordVia`, `updateRecordWithDependencies`, `deleteRecordVia` | automation steps, through `action-handlers/record/events.ts` |
| `createRecordProgram`, `updateRecordProgram`, `batchCreateProgram`, `batchUpdateProgram`, `upsertProgram` | the orchestrations above, and the `seed` command directly |

- Single and batch writes are separate programs (`write-record-programs.ts`, `batch-operations.ts`): a
  stamp added to one is absent from the others.
- Application code cannot import a rule placed in `src/presentation/api/tables/`: put a rule that
  every road needs in the application layer. The select-option check is the model, with its entry for
  automation steps (`findOptionViolationMessage`).
- Check that each caller passes everything the rule reads.
- Take an existing rule of the same kind as the control: the new one needs a call site wherever that
  one has one. A spec that posts one record proves the single create and nothing else.

## 13. Dead options, keys and exports

Start from the gates, and know what they cannot see. `Dead Option Census`
(`scripts/drift/check-dead-schema-options.ts`) fails on an `AppSchema` option nothing reads, but judges
only compound names of eight characters or more, and counts a mention in a comment or a string as a
read. Knip never reports an export tagged `@public`, nor one that only its own test imports.

Before calling anything dead:

1. **Run the same search on a sibling you know is live** (another option of the same block, another
   schema of the same file). If it finds no reader there either, the search is wrong, not the option.
2. **Look for what a search by name misses**: an allowlist that copies options one by one
   (`extractFieldTypePassthrough` in `src/presentation/render/elements/crud-form/`: a field option it
   does not copy never reaches the form), an `import * as` of the module, a key computed at runtime. The
   opposite trap is a homonym: a hit on the same name read from another block is not a reader.
3. **Look for an acceptance criterion that promises it** (`docs/user-stories/`, `specs/`). If there is
   one, whether to remove or implement the option is `product-specs-architect`'s decision.

Removing it: the key, its readers and its fallback go together. A key left in the schema after its
reader is gone still validates and does nothing. A user-facing key is first deprecated for one release
(`DEPRECATED_KEYS`), then removed with a row in the `removed-keys.ts` beside its feature and in the
upgrade guide; `Config Compatibility` fails on a bare "unknown key". Policy:
`docs/architecture/claude-md/commits-and-releases.md` § Config Stability at Release.
