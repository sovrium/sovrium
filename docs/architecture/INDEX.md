# Architecture Documentation Index

## Overview

This index provides a comprehensive guide to Sovrium's architecture documentation, showing relationships between architectural concepts and their implementation in infrastructure, enforcement mechanisms, and cross-references.

---

## Architecture Documents

### Core Architecture Patterns

| Document                          | Purpose                                                                              | Enforcement                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| **functional-programming.md**     | Pure functions, immutability, Effect.ts patterns                                     | ESLint (eslint-plugin-functional)                             |
| **layer-based-architecture.md**   | 4-layer architecture (fully implemented)                                             | ESLint boundaries (active, 636 lines in boundaries.config.ts) |
| **testing-strategy.md**           | F.I.R.S.T principles, test organization                                              | Bun Test + Playwright                                         |
| **performance-optimization.md**   | Pointer page: where the performance rules live (data loading, ADR-067 to 071)        | Data-loading drift gates, `perf:check` counts baseline        |
| **security-best-practices.md**    | Authentication, validation, CSRF/XSS protection                                      | ESLint Drizzle rules                                          |
| **dependency-risk-assessment.md** | Vendor risk, coupling analysis, contingency plans                                    | Quarterly review                                              |
| **quality-gates.md**              | Every quality gate's contract, one paragraph per gate                                | `bun run quality`; a red gate prints its paragraph's line     |
| **parallel-gates.md**             | Why lanes gate once, machine lock and slots, `ids:next`, rejected merge alternatives | `gates:lane`, `integrate:lanes`, the lock                     |
| **e2e-scope.md**                  | E2E scope mechanics: domains, argument order, `@perf`, time budgets                  | `scripts/dev/e2e-run.ts` exits 2                              |

### Architectural Decision Records (ADRs)

| Document                                                        | Purpose                                                         | Date       | Status                  |
| --------------------------------------------------------------- | --------------------------------------------------------------- | ---------- | ----------------------- |
| **decisions/001-validation-library-split.md**                   | Zod for client/OpenAPI, Effect Schema for server                | 2025-01-29 | Superseded (2026-09-03) |
| **decisions/002-domain-feature-isolation.md**                   | Strict feature isolation in domain models                       | 2025-01-29 | Superseded by 034       |
| **decisions/003-runtime-sql-migrations.md**                     | Runtime SQL generation from JSON config (not Drizzle .ts files) | 2025-01-25 | Accepted                |
| **decisions/004-presentation-layer-feature-based-structure.md** | Feature-based presentation layer organization                   | 2025-11-10 | Superseded by 034       |
| **decisions/005-authorization-strategy.md**                     | RBAC + field-level permissions with Better Auth                 | 2025-01-25 | Accepted                |
| **decisions/006-table-permission-configuration.md**             | Table permission storage in dedicated PostgreSQL table          | 2025-01-25 | Superseded by 018       |
| **decisions/007-soft-delete-by-default.md**                     | Soft delete via `deleted_at` for all tables                     | 2025-12-16 | Accepted                |
| **decisions/008-console-logging-policy.md**                     | Structured logging policy and Logger service usage              | 2026-01-29 | Accepted                |
| **decisions/009-effect-schema-in-domain-layer.md**              | Effect Schema as only permitted domain layer dependency         | 2026-01-29 | Accepted                |
| **decisions/019-eslint-architectural-exceptions.md**            | Criteria for justified eslint-disable comments                  | 2026-01-29 | Accepted                |
| **decisions/058-accessibility-standard-wcag-21-aa-and-rgaa.md** | WCAG 2.1 AA target, RGAA 4.1 method, engine vs operator duties  | 2026-11-02 | Accepted                |

> Full ADR registry (001–019): see `decisions/README.md`

### Cross-Cutting Architecture Patterns

| Document                                        | Purpose                                                                                                                                  | Enforcement                                            |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| **patterns/config-driven-schema-generation.md** | Runtime database schema generation from JSON config                                                                                      | ESLint boundaries + TypeScript + Effect Schema         |
| **patterns/theming-architecture.md**            | Domain-driven CSS compilation with Tailwind @theme directive                                                                             | ESLint boundaries + functional + TypeScript            |
| **patterns/i18n-centralized-translations.md**   | Centralized translations with config-driven i18n                                                                                         | Effect Schema validation                               |
| **patterns/error-handling-strategy.md**         | Effect.ts typed errors, createTaggedError factory                                                                                        | ESLint no-throw-statements + TypeScript                |
| **patterns/bounded-database-fan-out.md**        | Concurrency width against the shared connection pool                                                                                     | ESLint `sovrium/no-unbounded-promise-fanout`           |
| **patterns/markdown-link-integrity.md**         | Doc link + `#anchor` resolution across the corpus's two renderers                                                                        | `Docs Link Drift` in `bun run quality`                 |
| **patterns/use-case-conventions.md**            | Use-case naming (camelCase verbs), explicit `Effect.Effect<A,E,R>`, `Effect.fn`, no Promises                                             | `sovrium/use-case-export-naming` (enforcing) + review  |
| **patterns/islands-data-fetching.md**           | TanStack Query for island reads/writes; bespoke `useEffect` only for streams                                                             | Review (rule deferred until the W2-E drain)            |
| **patterns/docs-section-manifests.md**          | Section-manifest conventions and each section's placement decisions                                                                      | `Doc Description Length`, `docs-structure.test.ts`     |
| **patterns/harness-context.md**                 | Where an instruction to Claude Code lives (always-loaded, path-scoped rule, skill, script, hook), the context budgets, skill conventions | Instruction Budget gate + review                       |
| **patterns/model-evals.md**                     | Cross-model evals: how well an AI edits an app through the stdio config MCP, against the ADR-092 D4 bar                                  | Measurement only (`bun run eval:models`), never a gate |

---

## Cross-References: Architecture → Infrastructure

### Functional Programming

**Architecture Document**: `functional-programming.md`

**Related Infrastructure**:

- `@docs/infrastructure/framework/effect.md` - Effect.ts for functional programming
- `@docs/infrastructure/language/typescript.md` - TypeScript strict mode, readonly types
- `@docs/infrastructure/quality/eslint.md#functional-programming-enforcement` - Immutability rules
- `@docs/infrastructure/runtime/bun.md` - Native TypeScript execution

**Enforcement**:

- ✅ **eslint-plugin-functional**: Enforces `readonly`, prevents mutations, requires immutable data
- ✅ **TypeScript**: Strict mode, type safety, readonly types
- ⚠️ **Manual review**: Effect.gen patterns, pure functions in domain layer

**Key Concepts**:

- DRY (Don't Repeat Yourself) - single source of truth
- Pure functions (no side effects)
- Immutability (no mutations)
- Effect.ts for controlled side effects
- Composition over inheritance

---

### Layer-Based Architecture

**Architecture Document**: `layer-based-architecture.md`

**Related Infrastructure**:

- `@docs/infrastructure/quality/eslint.md#architectural-enforcement` - Boundary enforcement (active)
- `@docs/infrastructure/framework/effect.md` - Layer/Context for dependency injection
- `@docs/infrastructure/framework/hono.md` - Presentation layer (API routes)
- `@docs/infrastructure/ui/react.md` - Presentation layer (UI components)
- `@docs/infrastructure/database/drizzle.md` - Infrastructure layer (database)

**Enforcement**:

- ✅ **eslint-plugin-boundaries**: Active enforcement with 636 lines of configuration across 21+ element types in `eslint/boundaries.config.ts`
- ✅ **Directory structure**: Fully implemented 4-layer structure (`src/domain/`, `src/application/`, `src/infrastructure/`, `src/presentation/`)
- ✅ **Dependency direction**: Enforced at lint time — Presentation → Application → Domain ← Infrastructure

**Key Concepts**:

- **Domain** - Business logic, pure functions, Effect Schema models
- **Application** - Use cases, Effect programs, ports for dependency inversion
- **Infrastructure** - Database, auth, email, CSS compilation, logging
- **Presentation** - UI components, API routes, CLI, rendering

---

### Testing Strategy

**Architecture Document**: `testing-strategy.md`

**Related Infrastructure**:

- `@docs/infrastructure/testing/bun-test.md` - Unit testing with Bun Test
- `@docs/infrastructure/testing/playwright.md` - E2E testing with Playwright
- `@docs/infrastructure/quality/eslint.md` - Linting for tests
- `@docs/infrastructure/framework/effect.md` - Testing Effect programs

**Enforcement**:

- ✅ **GitHub Actions**: Automated test runs on CI/CD (`.github/workflows/`)
- ✅ **Pre-commit**: Can run tests locally before commit
- ✅ **Bun Test**: Built-in test runner (no jest/vitest needed)

**Key Concepts**:

- F.I.R.S.T principles (Fast, Isolated, Repeatable, Self-validating, Timely)
- Co-located unit tests (`**/*.test.ts`)
- Separate E2E tests (`specs/**/*.spec.ts`)
- Mock dates/random with Bun.spyOn

---

### Performance

**Architecture Document**: `performance-optimization.md` (a pointer page since 2026-12-08)

**Where the rules live**:

- `.claude/rules/data-loading.md` - the binding data-loading lines; long form in `data-loading.md`
- ADR-067 to ADR-071 - page data plan, write receipt and engine navigation, schema versus engine, read-set cache, read models
- `@docs/infrastructure/testing/performance-check.md` - `bun run perf:check`: counts and bytes gated, clocks reported

**Enforcement**:

- ✅ **Drift gates**: Data Plan Coverage, Change Feed Write Coverage, Write Receipt Coverage, Island Payload Budget, Performance Budget Drift
- ✅ **Lint**: the island rules (planned queries only, no hand cache write, no document reload)
- ✅ **Ratchet**: `scripts/baselines/perf-budgets.json`, held by `bun run perf:check --counts` (outside `bun run quality`)

---

### Security Best Practices

**Architecture Document**: `security-best-practices.md`

**Related Infrastructure**:

- `@docs/infrastructure/framework/better-auth.md` - Authentication, session management
- `@docs/infrastructure/framework/effect.md` - Effect Schema validation
- `@docs/infrastructure/database/drizzle.md` - Parameterized queries
- `@docs/infrastructure/quality/eslint.md#database-safety-rules` - WHERE clause enforcement
- `@docs/infrastructure/framework/hono.md` - CSRF middleware, security headers

**Enforcement**:

- ✅ **eslint-plugin-drizzle**: Enforces WHERE clauses on DELETE/UPDATE (prevents mass operations)
- ✅ **Better Auth**: Automatic password hashing (scrypt), secure session cookies
- ✅ **Effect Schema**: Validation everywhere — API inputs, domain models, config
- ✅ **TypeScript**: Type safety prevents many security bugs

**Key Concepts**:

- Authentication with Better Auth (secure sessions, httpOnly cookies)
- One validation library: Effect Schema (API inputs, domain, config); forms are hand-rolled and always re-validated server-side
- SQL injection prevention (Drizzle parameterized queries)
- XSS prevention (React auto-escaping)
- CSRF protection (sameSite cookies)

---

### Dependency Risk Assessment

**Architecture Document**: `dependency-risk-assessment.md`

**Related Infrastructure**:

- `@docs/infrastructure/dependency-sustainability.md` - Concrete dependency data (versions, licenses, alternatives)
- `@docs/infrastructure/framework/effect.md` - Effect.ts (Tier 1 dependency)
- `@docs/infrastructure/framework/better-auth.md` - Better Auth (Tier 1 dependency)
- `@docs/infrastructure/database/drizzle.md` - Drizzle ORM (Tier 2 dependency)
- `@docs/infrastructure/runtime/bun.md` - Bun runtime (Tier 2 dependency)

**Enforcement**:

- ✅ **eslint-plugin-boundaries**: Limits dependency coupling to appropriate layers
- ✅ **ESLint `no-restricted-imports`**: bans `zod` across all of `src/`, leaving Effect Schema as the only validation library ([ADR-001](./decisions/001-validation-library-split.md) is superseded)
- ✅ **ADR-009**: Accepts Effect as sole domain dependency with clear rationale
- ⚠️ **Quarterly review**: Manual review of dependency health and funding status

**Key Concepts**:

- Risk tiers (High/Medium/Low) based on coupling depth and replacement cost
- Port/adapter pattern (Effect Context.Tag) for swappable implementations
- Layer enforcement reduces blast radius of dependency changes
- Accepted risks documented with clear rationale (ADR-009 for Effect)

---

### Theming Architecture

**Architecture Document**: `patterns/theming-architecture.md`

**Related Infrastructure**:

- `@docs/infrastructure/ui/tailwind.md` - Tailwind CSS v4, @theme directive, JIT compilation
- `@docs/infrastructure/framework/effect.md` - Effect Schema for theme validation, functional compilation
- `@docs/infrastructure/quality/eslint.md#functional-programming-enforcement` - Immutability rules for theme models
- `@docs/infrastructure/quality/eslint.md#architectural-enforcement` - Layer boundaries for theme/CSS compiler

**Enforcement**:

- ✅ **eslint-plugin-boundaries**: Enforces domain theme models cannot import infrastructure
- ✅ **eslint-plugin-functional**: Enforces theme immutability, no mutations
- ✅ **TypeScript strict mode**: Type safety for theme models and CSS compiler
- ⚠️ **Manual review**: Semantic naming conventions, progressive scales, design system quality

**Key Concepts**:

- Domain-driven theme models (pure Effect Schemas)
- Infrastructure CSS compiler (Tailwind @theme generation)
- Zero variable substitution (direct Tailwind utilities only)
- Functional compilation with in-memory caching (Effect.Ref)
- Layer-based architecture integration (domain → infrastructure flow)

---

### Config-Driven Schema Generation / Runtime SQL Migrations

**Architecture Documents**: `patterns/config-driven-schema-generation.md`, `decisions/003-runtime-sql-migrations.md`

**Related Infrastructure**:

- `@docs/infrastructure/database/drizzle.md` - Drizzle ORM for static schemas (Better Auth)
- `src/infrastructure/database/{sql,schema,schema-migration,table-operations,generators}/` - the runtime DDL implementation itself. The `runtime-sql-migrations.md` quick reference and its 9-part deep dive were deleted 2026-09-03; they documented service names absent from `src/` (see the dated note in ADR-003)
- `@docs/infrastructure/framework/effect.md` - Effect Schema for config validation
- `@docs/infrastructure/runtime/bun.md` - bun:sql native driver for SQL execution
- `@docs/infrastructure/quality/eslint.md#architectural-enforcement` - Layer boundaries

**Enforcement**:

- ✅ **eslint-plugin-boundaries**: Infrastructure database layer isolated from application use-cases
- ✅ **TypeScript strict mode**: Type safety for SQL generator and migration executor
- ✅ **Effect Schema**: Runtime validation of JSON config (30+ field types)
- ⚠️ **Manual review**: SQL DDL correctness, transaction handling, checksum optimization

**Key Concepts**:

- JSON config as single source of truth for user-defined tables
- Direct SQL generation (not Drizzle .ts file generation)
- Transactional migrations (all-or-nothing with ROLLBACK)
- Checksum optimization (skip generation if config unchanged)
- ID-based rename detection (prevents data loss)
- Virtual fields (formula/rollup) skip column creation

**See Also**:

- [ADR 003: Runtime SQL Migrations](./decisions/003-runtime-sql-migrations.md) - Decision rationale and alternatives
- [Pattern: Config-Driven Schema Generation](./patterns/config-driven-schema-generation.md) - When to use, trade-offs, examples
- [E2E Specs](../../specs/migrations/) - 27 spec tests covering all migration scenarios

---

## Infrastructure Documentation Map

### Runtime & Language

| Document                 | Purpose                          | Used By                   |
| ------------------------ | -------------------------------- | ------------------------- |
| `runtime/bun.md`         | Bun runtime, package manager     | All architecture patterns |
| `language/typescript.md` | TypeScript compiler, strict mode | All architecture patterns |

### Frameworks

| Document                   | Purpose                                      | Used By                                           |
| -------------------------- | -------------------------------------------- | ------------------------------------------------- |
| `framework/effect.md`      | Functional programming, dependency injection | Functional Programming, Layer-Based Architecture  |
| `framework/hono.md`        | Web framework, API routes                    | Layer-Based Architecture (Presentation), Security |
| `framework/better-auth.md` | Authentication, session management           | Security Best Practices                           |

### Database

| Document              | Purpose                 | Used By                                                          |
| --------------------- | ----------------------- | ---------------------------------------------------------------- |
| `database/drizzle.md` | Drizzle ORM, PostgreSQL | Layer-Based Architecture (Infrastructure), Security, Performance |

### UI

| Document               | Purpose                           | Used By                                              |
| ---------------------- | --------------------------------- | ---------------------------------------------------- |
| `ui/react.md`          | React 19 (Compiler NOT available) | Layer-Based Architecture (Presentation), Performance |
| `ui/tailwind.md`       | Tailwind CSS v4, JIT compilation  | Performance Optimization                             |
| `ui/tanstack-query.md` | Server state management, caching  | Performance Optimization                             |
| `ui/tanstack-table.md` | Data tables                       | Layer-Based Architecture (Presentation)              |

### Quality

| Document              | Purpose                            | Used By                                 |
| --------------------- | ---------------------------------- | --------------------------------------- |
| `quality/eslint.md`   | Linting, architectural enforcement | All architecture patterns (enforcement) |
| `quality/bun-fmt.md`  | Code formatting (the gate)         | All architecture patterns               |
| `quality/bun-lint.md` | Linting (the gate's first pass)    | All architecture patterns               |
| `quality/prettier.md` | Runtime formatting library         | `sovrium build` output                  |
| `quality/knip.md`     | Dead code detection                | All architecture patterns               |

### Testing

| Document                | Purpose      | Used By          |
| ----------------------- | ------------ | ---------------- |
| `testing/bun-test.md`   | Unit testing | Testing Strategy |
| `testing/playwright.md` | E2E testing  | Testing Strategy |

### CI/CD & Release

| Document                    | Purpose                            | Used By                   |
| --------------------------- | ---------------------------------- | ------------------------- |
| `cicd/workflows.md`         | GitHub Actions, automated testing  | Testing Strategy          |
| `release/release-script.md` | Release script (`bun run release`) | All architecture patterns |

---

## Enforcement Mechanisms

Sovrium uses multiple layers of enforcement to ensure architectural principles are followed:

### 1. ESLint Enforcement (Build-Time)

| Plugin                        | What It Enforces                                       | Architecture Document       |
| ----------------------------- | ------------------------------------------------------ | --------------------------- |
| **eslint-plugin-functional**  | Immutability, no mutations, pure functions             | functional-programming.md   |
| **eslint-plugin-boundaries**  | Layer isolation (active, 21+ element types, 636 lines) | layer-based-architecture.md |
| **eslint-plugin-drizzle**     | WHERE clauses on DELETE/UPDATE                         | security-best-practices.md  |
| **eslint-plugin-react-hooks** | React hooks best practices                             | —                           |

**See**: `@docs/infrastructure/quality/eslint.md` for complete ESLint configuration

### 2. TypeScript Enforcement (Compile-Time)

| Feature                | What It Enforces             | Architecture Document     |
| ---------------------- | ---------------------------- | ------------------------- |
| **Strict mode**        | Type safety, no implicit any | functional-programming.md |
| **readonly types**     | Immutability at type level   | functional-programming.md |
| **Effect error types** | Explicit error handling      | functional-programming.md |

**See**: `@docs/infrastructure/language/typescript.md` for TypeScript configuration

### 3. Effect.ts Enforcement (Runtime)

| Feature           | What It Enforces                | Architecture Document       |
| ----------------- | ------------------------------- | --------------------------- |
| **Effect Schema** | Server-side input validation    | security-best-practices.md  |
| **Layer/Context** | Dependency injection boundaries | layer-based-architecture.md |
| **Effect.gen**    | Controlled side effects         | functional-programming.md   |

**See**: `@docs/infrastructure/framework/effect.md` for Effect.ts patterns

### 4. Better Auth Enforcement (Runtime)

| Feature                        | What It Enforces             | Architecture Document      |
| ------------------------------ | ---------------------------- | -------------------------- |
| **Automatic password hashing** | Secure password storage      | security-best-practices.md |
| **Session cookies**            | HttpOnly, Secure, SameSite   | security-best-practices.md |
| **Session expiration**         | Automatic session management | security-best-practices.md |

**See**: `@docs/infrastructure/framework/better-auth.md` for authentication patterns

### 5. Testing Enforcement (CI/CD)

| Tool               | What It Enforces    | Architecture Document |
| ------------------ | ------------------- | --------------------- |
| **Bun Test**       | Unit tests pass     | testing-strategy.md   |
| **Playwright**     | E2E tests pass      | testing-strategy.md   |
| **GitHub Actions** | Automated test runs | testing-strategy.md   |

**See**: `@docs/infrastructure/testing/` for testing documentation

---

## Validation: One Library

Sovrium validates with **Effect Schema** at every boundary:

| Context          | Library           | Use Case                                                         | Architecture Document      |
| ---------------- | ----------------- | ---------------------------------------------------------------- | -------------------------- |
| **Server-side**  | **Effect Schema** | API input validation, domain models, business logic              | security-best-practices.md |
| **API contract** | **Effect Schema** | `src/domain/models/api/` schemas rendered to OpenAPI JSON Schema | security-best-practices.md |
| **Client-side**  | none              | Forms are hand-rolled; the server re-validates every submission  | security-best-practices.md |

**Why one?**

- One schema language across every layer — no translation step between domain and contract
- Integrates with the Effect.ts ecosystem and its typed error channel
- `zod` is banned across all of `src/` by `eslint/infrastructure.config.ts`

**See**:

- `@docs/infrastructure/framework/effect.md` for Effect Schema
- `@docs/infrastructure/api/zod-hono-openapi.md` for how the OpenAPI document is assembled

---

## Common Patterns

### Pattern: React Component with Form Validation

**Architecture Documents**: security-best-practices.md, layer-based-architecture.md

**Infrastructure Stack**:

1. React 19 (`ui/react.md`) - Component rendering
2. Hand-rolled form state — `react-hook-form` was removed 2026-09-03 (zero imports)
3. Tailwind CSS (`ui/tailwind.md`) - Styling with utility classes

**Example Location**: `src/presentation/render/`

---

### Pattern: API Route with Effect.ts

**Architecture Documents**: functional-programming.md, layer-based-architecture.md, security-best-practices.md

**Infrastructure Stack**:

1. Hono (`framework/hono.md`) - HTTP routing
2. Effect.ts (`framework/effect.md`) - Application logic
3. Effect Schema (`framework/effect.md`) - Input validation
4. Drizzle ORM (`database/drizzle.md`) - Database queries
5. Better Auth (`framework/better-auth.md`) - Authentication

**Example Location**: `src/presentation/api/<slug>/`, `src/application/use-cases/<slug>/`

---

### Pattern: Database Query with Safety

**Architecture Documents**: security-best-practices.md, layer-based-architecture.md, patterns/bounded-database-fan-out.md

**Infrastructure Stack**:

1. Drizzle ORM (`database/drizzle.md`) - Parameterized queries
2. Effect.ts (`framework/effect.md`) - Error handling
3. ESLint Drizzle plugin (`quality/eslint.md#database-safety-rules`) - WHERE clause enforcement

**Example Location**: `src/infrastructure/database/repositories/`

---

## Implementation Status

### ✅ Implemented and Enforced

- **Functional Programming**: ESLint enforces immutability, TypeScript enforces types
- **Layer-Based Architecture**: 4-layer directory structure fully implemented (`src/domain/`, `src/application/`, `src/infrastructure/`, `src/presentation/`)
- **ESLint Boundaries**: Active enforcement with 636 lines of configuration in `eslint/boundaries.config.ts` (21+ element types)
- **Effect.ts Patterns**: Effect Schema validates inputs, Effect.gen handles effects
- **Security**: Better Auth handles authentication, Drizzle prevents SQL injection
- **Testing**: Bun Test + Playwright run automatically on CI/CD
- **Tailwind CSS**: JIT compilation with programmatic CSS compiler

### ⚠️ Not Available

- **React 19 Compiler**: Automatic memoization NOT available (Bun lacks `babel-plugin-react-compiler`). Use manual `useMemo`/`useCallback` when measured performance issues occur.

---

## How to Use This Index

### When Implementing a Feature

1. **Check Architecture Documents**: Understand principles (functional-programming.md, layer-based-architecture.md)
2. **Review Infrastructure Docs**: Learn technology usage (effect.md, hono.md, drizzle.md)
3. **Check Enforcement**: Understand what's enforced automatically (eslint.md)
4. **Follow Patterns**: Use common patterns from this index
5. **Write Tests**: Follow testing-strategy.md principles

### When Reviewing Code

1. **Check ESLint**: Ensure no violations (`bun run lint`)
2. **Check TypeScript**: Ensure type safety (`bun run typecheck`)
3. **Check Tests**: Ensure tests pass (`bun test`)
4. **Review Architecture**: Ensure principles followed (functional-programming.md)
5. **Review Security**: Ensure best practices followed (security-best-practices.md)

### When Adding New Infrastructure

1. **Document Technology**: Create infrastructure doc (e.g., `docs/infrastructure/utility/new-tool.md`)
2. **Update AGENTS.md**: Add to Core Stack table if major technology
3. **Update This Index**: Add cross-references to relevant architecture documents
4. **Add Enforcement**: Configure ESLint rules if applicable
5. **Add Tests**: Document testing approach

---

## Quick Links

### Architecture Documents

- [Functional Programming](./functional-programming.md)
- [Layer-Based Architecture](./layer-based-architecture.md)
- [Testing Strategy](./testing-strategy.md)
- [Performance: where the rules live](./performance-optimization.md)
- [Security Best Practices](./security-best-practices.md)

### Key Infrastructure Documents

- [Effect.ts Framework](../infrastructure/framework/effect.md)
- [ESLint Configuration](../infrastructure/quality/eslint.md)
- [Bun Runtime](../infrastructure/runtime/bun.md)
- [Better Auth](../infrastructure/framework/better-auth.md)
- [Drizzle ORM](../infrastructure/database/drizzle.md)

### Main Project Documentation

- [AGENTS.md](../../AGENTS.md) - Quick reference, for every AI coding agent
- [CLAUDE.md](../../CLAUDE.md) - What only Claude Code needs

---

**Last Updated**: 2026-03-03
**Maintained By**: repo-toolchain-architect agent
