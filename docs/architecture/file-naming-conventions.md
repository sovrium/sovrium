# File Naming Conventions

> **Purpose**: Establish consistent, predictable file naming patterns across all layers of the Sovrium architecture.
>
> **Status**: ✅ Active - Enforced via `eslint-plugin-check-file`
>
> **Last Updated**: 2025-10-17

## Table of Contents

- [Philosophy](#philosophy)
- [General Principles](#general-principles)
- [Domain Layer Conventions](#domain-layer-conventions)
- [Application Layer Conventions](#application-layer-conventions)
- [Infrastructure Layer Conventions](#infrastructure-layer-conventions)
- [Presentation Layer Conventions](#presentation-layer-conventions)
- [Test File Conventions](#test-file-conventions)
- [Quick Reference](#quick-reference)
- [Migration Guide](#migration-guide)
- [Enforcement](#enforcement)

---

## Philosophy

Sovrium's file naming conventions follow these guiding principles:

### 1. **Simplicity First**

Use **one default case style** (kebab-case) for 95% of files. Minimize decision fatigue by reducing case style variations.

### 2. **File Name ≠ Export Name**

File names are for **filesystem organization** (kebab-case), while export names follow **language conventions** (camelCase functions, PascalCase classes/components). This decoupling makes naming universal.

```typescript
// ✅ CORRECT - File and export names can differ
// File: start-server.ts
export const startServer = () => Effect.gen(...)

// File: config-rejected.ts
export class InvalidConfigError { ... }
```

### 3. **Discoverability**

File names should reveal **intent** and **purpose** at a glance. Developers and AI assistants should be able to locate files through intuitive search patterns.

### 4. **TypeScript-Friendly**

All names support TypeScript's import autocomplete and IDE navigation. Path aliases (`@/`) work seamlessly with file names.

### 5. **Ecosystem Alignment**

Naming patterns match ecosystem conventions:

- **Web URLs** - kebab-case for routes (`/api/health`)
- **CLI tools** - kebab-case for scripts (`update-license.sh`)
- **React hooks** - kebab-case with `use-` prefix (`use-mobile.ts`)
- **UI components** - kebab-case for reusable components (`button.tsx`)

---

## General Principles

### One style: kebab-case, everywhere

> **No directory has a naming exception**, page-level React components included
> ([ADR-034](decisions/034-placement-architecture-one-derivable-home-per-file.md)). Do not add one
> to `eslint/file-naming.config.ts`: a per-directory exception is exactly how "what is this file
> called?" stops being derivable.

```text
src/application/use-cases/server/start-server.ts
src/domain/errors/config-rejected.ts
src/presentation/render/page/dynamic-page.tsx
src/presentation/design/button-default-classes.ts
```

### File Naming Format

```
{kebab-case}.{extension}
```

**Rules:**

- **Lowercase, always** - kebab-case in `src/` and in `scripts/`, with no exceptions
- **Hyphen separators** - Words separated by hyphens: `user-profile.ts`
- **No underscores** - Except in test files: `name.test.ts`
- **No spaces** - Use hyphens for readability
- **No directory exemptions** - `check-file/folder-naming-convention` carries no
  `ignoreWords`; the last one (`_shared`) went when the last such directory did

### Extension Strategy

| Extension   | Usage                                                    |
| ----------- | -------------------------------------------------------- |
| `.ts`       | TypeScript files (schemas, functions, classes, services) |
| `.tsx`      | React components (JSX syntax required)                   |
| `.test.ts`  | Unit tests (Bun Test, co-located with source)            |
| `.test.tsx` | React component unit tests                               |
| `.spec.ts`  | E2E tests (Playwright, in `specs/` directory)            |

### Index Files

**Purpose**: Aggregate exports for convenient imports

```typescript
// ✅ CORRECT - src/domain/models/app/index.ts
export * from './name.ts'
export * from './version.ts'
export * from './description.ts'
export const AppSchema = Schema.Struct({/* ... */})
```

**Usage:**

- **Domain models** - `index.ts` exports all related schemas
- **Presentation components** - `index.ts` re-exports UI primitives
- **Application ports** - `index.ts` aggregates related interfaces

**Naming:**

- Always `index.ts` (lowercase)
- One `index.ts` per feature subdirectory

---

## Domain Layer Conventions

The domain layer uses **declarative naming** - files describe **what they contain**, not **what they do**.

**All files use kebab-case** (no exceptions).

### Schema Files

**Pattern**: `{entity-name}.ts` or `{property-name}.ts`

**Location**: `src/domain/models/{feature}/`

**Purpose**: Effect Schema definitions for domain entities

```
src/domain/models/app/
├── index.ts              # Main AppSchema + re-exports
├── name.ts               # NameSchema (app name validation)
├── version.ts            # VersionSchema (semver validation)
└── description.ts        # DescriptionSchema (description validation)
```

**Examples:**

```typescript
// ✅ CORRECT
src / domain / models / app / name.ts // exports NameSchema
src / domain / models / table / field - types.ts // exports FieldTypeSchema
src / domain / models / page / route.ts // exports RouteSchema

// ❌ INCORRECT
src / domain / models / app / Name.ts // Don't use PascalCase
src / domain / models / app / AppName.ts // Don't use PascalCase
src / domain / models / app / validate - name.ts // Don't use action verbs
src / domain / models / app / name.schema.ts // Don't add .schema suffix
```

**Why this pattern:**

- **File name simplicity** - `name.ts` is obvious and clean
- **Export flexibility** - Can export `NameSchema`, `Name` type, validation functions
- **Auto-import** - TypeScript autocomplete works seamlessly
- **Scalability** - Easy to add new properties without conflicts

### Validator and Domain-Service Files

**Pattern**: `{subject}-validation.ts` for a rule, `{subject}-service.ts` for a
computation. Kebab-case, noun-first, as everywhere else in this document.

**Location**: beside the schema they serve, inside the `AppSchema` property
directory that owns the concern — `src/domain/models/app/<property>/` — or, when
the helper names no feature at all, `src/domain/kernel/<topic>/`.

**Purpose**: pure validation and pure domain logic, with no side effects.

**No directory of its own**: there is no `validators/`, `services/` or `utils/`
under `src/domain/`. "Service, util or validator" is a judgement call two people
make differently, so a directory per answer would give one concern several
defensible homes. Neither suffix is re-exported by its property's `index.ts` —
a manifest there lists schema files only.

The live law, with its decision tree and the gates that hold it, is
`.claude/rules/layout.md`.

### Domain Error Classes

**Pattern**: `{error-type}-error.ts` (kebab-case)

**Location**: `src/domain/errors/`

**Purpose**: Domain-specific error classes

```
src/domain/errors/
├── config-rejected.ts         # Configuration validation errors
├── invalid-table-error.ts     # Table schema errors
└── invalid-route-error.ts     # Route validation errors
```

**Examples:**

```typescript
// ✅ CORRECT
// File: src/domain/errors/config-rejected.ts
export class InvalidConfigError {
  readonly _tag = 'InvalidConfigError'
  constructor(readonly cause: unknown) {}
}

// ❌ INCORRECT
src / domain / errors / InvalidConfigError.ts // Don't use PascalCase
src / domain / errors / config - error.ts // Include error type descriptor
```

**Why kebab-case for errors:**

- **Consistency** - All files use same casing (simple mental model)
- **File ≠ export** - `config-rejected.ts` exports the `ConfigRejected` tagged error
- **Discoverability** - Easy to search for `*-error.ts` files

---

## Application Layer Conventions

The application layer uses **action-oriented naming** - files describe **what they do** (orchestration, use cases).

**All files use kebab-case** (no exceptions).

### Use Case Files

**Pattern**: `{action-verb}-{entity}.ts` (kebab-case)

**Location**: `src/application/use-cases/{phase}/`

**Purpose**: Effect programs orchestrating business workflows

```
src/application/use-cases/
├── server/
│   └── start-server.ts         # Start Hono server
├── config/
│   ├── load-config.ts          # Load & validate config
│   └── watch-config.ts         # Watch for changes
└── database/
    ├── create-tables.ts        # Generate DB schema
    └── migrate-database.ts     # Run migrations
```

> There is deliberately no `stop-server.ts` use case. Shutdown is not a
> workflow the application layer orchestrates — it is signal handling bound to
> the process, so it lives in the infrastructure layer as
> `src/infrastructure/server/lifecycle.ts` (`installShutdownHandlers`).

**Examples:**

```typescript
// ✅ CORRECT
// File: src/application/use-cases/server/start-server.ts
export const startServer = (app, options) => Effect.gen(...)

// File: src/application/use-cases/auth/authenticate-user.ts
export const authenticateUser = (credentials) => Effect.gen(...)

// ❌ INCORRECT
src/application/use-cases/server/StartServer.ts       // Don't use PascalCase
src/application/use-cases/server/server.ts            // Missing action verb
src/application/use-cases/server/serverStart.ts       // Use kebab-case
```

**Why kebab-case for use cases:**

- **Simplicity** - One case style for all code files
- **File ≠ export** - `start-server.ts` exports `startServer` function perfectly fine
- **URL-friendly** - Matches web routing conventions (`/api/start-server`)
- **Consistency** - Matches service and utility naming across project

**Edge cases:**

- **Multi-word actions** - Use kebab-case: `register-user-account.ts`, `generate-auth-token.ts`
- **CRUD operations** - Be specific: `create-table.ts`, `update-table-schema.ts`, `delete-table.ts`

### Port Interface Files

**Pattern**: `{service-name}.ts` or `i-{service-name}.ts` (kebab-case)

**Location**: `src/application/ports/`

**Purpose**: Dependency inversion interfaces for infrastructure

```
src/application/ports/
├── config-loader.ts       # or i-config-loader.ts
├── database.ts            # or i-database.ts
├── email-service.ts       # or i-email-service.ts
└── file-storage.ts        # or i-file-storage.ts
```

**Examples:**

```typescript
// ✅ CORRECT (Option 1: without prefix)
// File: src/application/ports/config-loader.ts
export interface ConfigLoader {
  loadConfig(path: string): Effect.Effect<Config, ConfigLoadError>
}

// ✅ CORRECT (Option 2: with i- prefix if you prefer)
// File: src/application/ports/i-config-loader.ts
export interface IConfigLoader {
  loadConfig(path: string): Effect.Effect<Config, ConfigLoadError>
}

// ❌ INCORRECT
src / application / ports / IConfigLoader.ts // Don't use PascalCase
src / application / ports / ConfigLoader.ts // Don't use PascalCase
src / application / ports / config - loader - port.ts // Don't add "port" suffix
```

**Why kebab-case for ports:**

- **Consistency** - Same casing as all other files
- **File ≠ export** - `config-loader.ts` can export `ConfigLoader` or `IConfigLoader` interface
- **Optional prefix** - Use `i-` prefix in filename if you prefer (matches export name)

### Application Service Files

> **This section is superseded by [ADR-034](decisions/034-placement-architecture-one-derivable-home-per-file.md).**
> There is no **src/application/services/** directory. The application layer's children are exactly
> `use-cases/`, `ports/` and `errors/`, and the boundary rules have no element type for one. A
> cross-cutting application utility goes to the use-case slug that owns it, or to
> `domain/kernel/<topic>/` if it is feature-free. Kept rather than deleted because the
> NAMING rule below — kebab-case, a descriptive noun, never a verb, never PascalCase — is
> unchanged and applies wherever the file lands.

**Pattern**: `{service-name}.ts` (kebab-case)

**Location**: ~~src/application/services/~~ — see the note above

**Purpose**: Cross-cutting application utilities

The naming rule, with the directory it now applies in:

```text
src/application/use-cases/<slug>/
  error-handling.ts       # CORRECT   — kebab-case, a descriptive noun
  ErrorHandling.ts        # INCORRECT — PascalCase
  handleError.ts          # INCORRECT — a verb; name what it IS, not what it does
```

A feature-free helper with no slug goes to `src/domain/kernel/<topic>/` instead. The
choice between the two is line 3 of the decision tree in `.claude/rules/layout.md`, not a
judgement call.

### Application Error Classes

**Pattern**: `{error-type}-error.ts` (kebab-case)

**Location**: `src/application/errors/`

**Purpose**: Application-layer error classes

```
src/application/errors/
├── server-start-error.ts              # Server startup errors
├── database-connection-error.ts       # DB connection failures
└── config-load-error.ts               # Config loading errors
```

**Examples:**

```typescript
// ✅ CORRECT
// File: src/application/errors/server-start-error.ts
export class ServerStartError {
  readonly _tag = 'ServerStartError'
  constructor(readonly cause: unknown) {}
}

// ❌ INCORRECT
src / application / errors / ServerStartError.ts // Don't use PascalCase
src / application / errors / server - start.ts // Include "error" suffix
```

---

## Infrastructure Layer Conventions

The infrastructure layer uses **service-oriented naming** - files describe **external dependencies** they interact with.

**All files use kebab-case** (no exceptions).

### Service Implementation Files

**Pattern**: `{service-name}.ts` (kebab-case)

**Location**: `src/infrastructure/{service-type}/`

**Purpose**: Infrastructure service implementations

```
src/infrastructure/server/
├── server.ts              # ✅ EXISTING - Hono server
└── lifecycle.ts           # ✅ EXISTING - Shutdown handling

src/infrastructure/css/
└── compiler.ts            # ✅ EXISTING - Tailwind compiler
```

**Examples:**

```typescript
// ✅ CORRECT
src/infrastructure/server/server.ts
export const createServer = (config) => Effect.gen(...)

src/infrastructure/css/compiler.ts
export const compileCSS = () => Effect.gen(...)

// ❌ INCORRECT
src/infrastructure/server/Server.ts           // Don't use PascalCase
src/infrastructure/server/createServer.ts     // Use noun, not verb
src/infrastructure/server/server-service.ts   // Don't add "service" suffix
```

**Why this pattern:**

- **Kebab-case** - Universal file naming standard
- **Descriptive** - Service name indicates external dependency
- **Consistency** - All infrastructure follows same pattern

### Repository Files

**Pattern**: `{entity}-repository.ts` (kebab-case)

**Location**: `src/infrastructure/database/repositories/`

**Purpose**: Repository pattern implementations

```
src/infrastructure/database/repositories/
├── user-repository.ts      # User data access
└── table-repository.ts     # Generic CRUD for config tables
```

**Examples:**

```typescript
// ✅ CORRECT
// File: src/infrastructure/database/repositories/user-repository.ts
export class UserRepository implements IUserRepository {
  /* ... */
}

// ❌ INCORRECT
src / infrastructure / database / repositories / UserRepository.ts // Don't use PascalCase
src / infrastructure / database / repositories / user.ts // Include "repository" suffix
```

**Why kebab-case for repositories:**

- **Consistency** - Same as all other files
- **File ≠ export** - `user-repository.ts` exports `UserRepository` class just fine

### Adapter Files

**Pattern**: `{technology}.ts` (kebab-case)

**Location**: `src/infrastructure/{service-type}/`

**Purpose**: Third-party service adapters

```
src/infrastructure/email/
├── smtp.ts                # SMTP implementation
└── resend.ts              # Resend API implementation

src/infrastructure/storage/
├── local.ts               # Local file system
└── s3.ts                  # S3-compatible storage

src/infrastructure/auth/providers/
├── google.ts              # Google OAuth
└── github.ts              # GitHub OAuth
```

**Examples:**

```typescript
// ✅ CORRECT
src/infrastructure/email/smtp.ts
export const sendEmailViaSMTP = (config) => Effect.gen(...)

src/infrastructure/storage/s3.ts
export const uploadToS3 = (file) => Effect.gen(...)

// ❌ INCORRECT
src/infrastructure/email/SMTP.ts              // Use lowercase
src/infrastructure/email/smtp-adapter.ts      // Don't add "adapter" suffix
```

### Layer Composition Files

**Pattern**: `{layer-name}-layer.ts` (kebab-case)

**Location**: `src/infrastructure/layers/`

**Purpose**: Effect Layer composition for dependency injection

```
src/infrastructure/layers/
├── app-layer.ts           # Main application layer
├── database-layer.ts      # Database layer (Phase 2)
└── services-layer.ts      # Services layer
```

**Examples:**

```typescript
// ✅ CORRECT
// File: src/infrastructure/layers/app-layer.ts
export const AppLayer = Layer.mergeAll(DatabaseLayer, ServicesLayer)

// ❌ INCORRECT
src / infrastructure / layers / AppLayer.ts // Don't use PascalCase
src / infrastructure / layers / application.ts // Include "layer" suffix
```

**Why kebab-case for layers:**

- **Consistency** - Universal naming standard
- **File ≠ export** - `app-layer.ts` exports `AppLayer` constant

---

## Presentation Layer Conventions

The presentation layer separates **API routes** (Hono) from **React components** (UI).

### React Component Files

**Pattern**: `{component}.tsx` — kebab-case, whatever the component is.

**Location**: one of THREE trees, and which one is decided by where the component RUNS,
not by how big it is:

| Tree                        | Runs                                             | Example                                    |
| --------------------------- | ------------------------------------------------ | ------------------------------------------ |
| `src/presentation/render/`  | on the server, per request                       | `render/page/dynamic-page.tsx`             |
| `src/presentation/islands/` | in the browser                                   | `islands/data-table/data-table-island.tsx` |
| `src/presentation/design/`  | both — a class recipe or a node both trees mount | `design/form-glyphs.tsx`                   |

```typescript
// CORRECT — every component file, every tree
// File: src/presentation/render/page/dynamic-page.tsx
export function DynamicPage({ app }) {
  /* ... */
}

// File: src/presentation/render/elements/component-renderer.tsx
export function ComponentRenderer({ component }) {
  /* ... */
}

// INCORRECT
src / presentation / render / page / DynamicPage.tsx // PascalCase is gone; see above
```

The EXPORT stays PascalCase — React requires it — and the file does not. That is the
general rule of this document (`File ≠ export`) applied to components, not an exception
to it.

**Edge cases:**

- **Multi-word components** - kebab-case: `alert-dialog.tsx`, `input-group.tsx`
- **Component variants** - a separate file: `button-default-classes.ts` (see below)

### Variant Files (CVA)

**Pattern**: `{component}-variants.ts`

**Location**: `src/presentation/design/` (shared by both trees) or `src/presentation/render/styling/`

**Purpose**: Class Variance Authority (CVA) variant definitions for components with multiple visual variants

```
src/presentation/render/styling/
├── button-variants.ts      # buttonVariants CVA definition
└── badge-variants.ts       # badgeVariants CVA definition
```

**Examples:**

```typescript
// ✅ CORRECT
src / presentation / styling / button - variants.ts
export const buttonVariants = cva('inline-flex items-center...', {
  variants: {/* ... */},
})

// ❌ INCORRECT
src / presentation / styling / ButtonVariants.ts // Use kebab-case
src / presentation / styling / button.variants.ts // Use hyphen, not dot
```

### React Hook Files

**Pattern**: `use-{hook-name}.ts`

**Location**: `src/presentation/render/props/`

**Purpose**: React hook definitions

```
src/presentation/render/props/
├── use-mobile.ts          # ✅ EXISTING - useIsMobile hook
└── use-sidebar.ts         # ✅ EXISTING - useSidebar hook
```

**Examples:**

```typescript
// ✅ CORRECT - Standalone hooks (use-* pattern in hooks/ directory)
src / presentation / hooks / use - mobile.ts
export function useIsMobile() {
  /* ... */
}

src / presentation / hooks / use - sidebar.ts
export function useSidebar() {
  /* ... */
}

// ❌ INCORRECT
src / presentation / hooks / mobile.ts // Missing "use-" prefix
src / presentation / hooks / useMobile.ts // Use kebab-case
```

### Utility Files

**Pattern**: `{utility-name}.ts` (kebab-case)

**Location**: `src/presentation/design/` or `src/presentation/render/styling/`

**Purpose**: Presentation layer utilities (pure functions)

```
src/presentation/render/styling/
├── cn.ts                  # ✅ EXISTING - className merger (Tailwind utility)
└── variant-classes.ts     # ✅ EXISTING - Common variant utilities

src/presentation/utils/
└── render-homepage.tsx    # ✅ EXISTING - SSR homepage rendering
```

**Examples:**

```typescript
// ✅ CORRECT
src / presentation / styling / variant - classes.ts
export const COMMON_INTERACTIVE_CLASSES = '...'

src / presentation / styling / theme - utils.ts
export function getThemeClass(variant: string) {
  /* ... */
}

// ❌ INCORRECT
src / presentation / styling / VariantClasses.ts // Use kebab-case
src / presentation / styling / classNameMerger.ts // Use kebab-case
```

### API Route Files

> **Rewritten in W5a.** The section that stood here described a file-per-URL tree
> under an `api/routes/` subtree with Next.js-style `[param].ts` dynamic
> segments. Neither has ever existed in this repository: Hono takes its path
> parameters as `:table` in the route STRING, so a bracketed filename would have
> been decoration, and W5a deleted the `routes/` directory itself. It is
> rewritten rather than annotated because a naming convention nobody can follow
> is worse than no section — see [ADR-034](decisions/034-placement-architecture-one-derivable-home-per-file.md).

**Location**: `src/presentation/api/<slug>/` — one directory per feature slug,
from the canonical list. **Where a route lives is derived from its FEATURE, not
from its URL.**

**Pattern**: `routes.ts` is the slug's entry point — the file that registers the
Hono routes. Everything else in the directory is named for what it does:
`*-routes.ts` for a second registration group, `*-handlers.ts` for the handler
bodies, `*-guards.ts` for the access checks, `openapi.ts` for the slug's document
fragment, `validation.ts` and `*-parsers.ts` for request shaping.

```
src/presentation/api/
├── compose-api-routes.ts   # the composition root — imports each slug's routes.ts
├── client.ts               # the typed RPC client
├── tables/
│   ├── routes.ts           # entry point
│   ├── record-write-handlers.ts
│   ├── validation.ts
│   └── link-reader.ts
├── auth/
│   └── routes.ts
├── runtime/                # TIER: helpers two or more slugs share
├── middleware/             # TIER: the app-wide chain
└── openapi/                # TIER: document assembly
```

Three tiers sit beside the slugs and are reachable from all of them. A helper
used by two or more slugs belongs in `runtime/`; one used by a single slug stays
in that slug. A slug reaching ANOTHER slug is a measured exception and has to be
declared in `API_CROSS_SLUG_EDGES` (`eslint/layout.ts`) with its reason —
`boundaries` fails an undeclared one, and Layout Drift counts them the other way
round.

**Examples:**

```typescript
// ✅ CORRECT — the slug's entry point; the URL parameter lives in the route string
// src/presentation/api/tables/routes.ts
honoApp.get('/api/tables/:tableId/records', (c) => handleListRecords(c, resolveApp()))

// ✅ CORRECT — a handler file, named for its job
// src/presentation/api/tables/record-write-handlers.ts

// ❌ INCORRECT
src / presentation / api / tables / Routes.ts //          PascalCase
src / presentation / api / tables / [tableId].ts //       not a router convention Hono has
src / presentation / api / routes / tables / records.ts // `routes/` was deleted in W5a
src / presentation / api / utils / table - queries.ts //  `utils/` accepts anything, so it decides nothing
```

### Middleware Files

**Pattern**: `{middleware-name}.ts`

**Location**: `src/presentation/api/middleware/`

**Purpose**: Hono middleware functions

```
src/presentation/api/middleware/
├── auth.ts                # Session resolution
├── api-auth-guards.ts     # The API-wide auth guards
├── admin-route-guards.ts  # The /api/admin/* guards
├── request-guards.ts      # Request-shape guards
├── client-ip.ts           # Client-IP resolution
├── table.ts               # Table-scoped guards
└── validation.ts          # Request validation
```

Real contents, listed rather than imagined: the tree above used to show a
`cors.ts` and an `error.ts` that do not exist here — CORS is applied by
`setupAuthRoutes` for `/api/auth/*`, and error shaping goes through
`sanitizeError` in `api/runtime/`, not through a middleware file.

**Examples:**

```typescript
// ✅ CORRECT
src / presentation / api / middleware / auth.ts
export const authMiddleware = (c, next) => {
  /* ... */
}

// ❌ INCORRECT
src / presentation / api / middleware / Auth.ts // Use lowercase
src / presentation / api / middleware / authentication.ts // Keep names concise
src / presentation / api / middleware / auth - middleware.ts // Don't add "middleware" suffix
```

---

## Test File Conventions

Sovrium follows **F.I.R.S.T principles** with separate conventions for unit tests and E2E tests.

### Unit Test Files

**Pattern**: `{source-file}.test.ts` (same name as source + `.test.ts`)

**Location**: Co-located with source file

**Purpose**: Bun Test unit tests for individual functions/components

```
src/domain/models/app/
├── name.ts
├── name.test.ts           # ✅ EXISTING - Unit tests for NameSchema

src/presentation/utils/
├── cn.ts
├── cn.test.ts             # ✅ EXISTING - Unit tests for cn function

src/infrastructure/css/
├── compiler.ts
└── compiler.test.ts       # ✅ EXISTING - Unit tests for compileCSS
```

**Examples:**

```typescript
// ✅ CORRECT
src / domain / models / app / name.test.ts
import { test, expect } from 'bun:test'
import { NameSchema } from './name.ts'

test('validates npm package names', () => {
  /* ... */
})

// ❌ INCORRECT
src / domain / models / app / name.spec.ts // Use .test.ts for unit tests
src / domain / models / app / name - test.ts // Use dot separator
src / domain / models / app / test - name.ts // Keep source name first
```

**Why this pattern:**

- **Co-location** - Tests live next to source code
- **Naming convention** - `.test.ts` suffix identifies unit tests
- **Bun Test** - Uses Bun's built-in test runner
- **Discoverability** - Easy to find tests for any file

### E2E Test Files

**Pattern**: `{feature}.spec.ts` (descriptive feature name + `.spec.ts`)

**Location**: `specs/{feature-domain}/`

**Purpose**: Playwright E2E tests for end-to-end workflows

```
specs/
├── app/
│   ├── name.spec.ts           # ✅ EXISTING - App name display tests
│   ├── version.spec.ts        # ✅ EXISTING - App version display tests
│   └── description.spec.ts    # ✅ EXISTING - App description display tests
├── tables/
│   └── crud-operations.spec.ts
└── pages/
    └── dynamic-routing.spec.ts
```

**Examples:**

```typescript
// ✅ CORRECT
tests / app / name.spec.ts
import { test, expect } from '@playwright/test'

test('should display app name as title', async ({ page }) => {
  // Test implementation
})

// ❌ INCORRECT
tests / app / name.test.ts // Use .spec.ts for E2E tests
tests / app / AppNameTests.spec.ts // Use kebab-case
tests / name.spec.ts // Include feature domain (app/)
```

### Test Fixture Files

**Pattern**: `{fixture-name}.ts` or `index.ts`

**Location**: `specs/fixtures/` or `specs/{feature}/fixtures.ts`

**Purpose**: Shared test fixtures and utilities

```
specs/
├── fixtures/
│   └── index.ts               # ✅ EXISTING - Global fixtures
└── app/
    └── name.spec.ts
```

---

## Quick Reference

### Universal Rule

**Default**: Use **kebab-case** for all files
**Exception**: Use **PascalCase** only for page-level components

### All Layers (kebab-case)

| File Type     | Pattern                   | Example                 | Layer          |
| ------------- | ------------------------- | ----------------------- | -------------- |
| Schema        | `{entity}.ts`             | `name.ts`               | Domain         |
| Validator     | `{type}.ts`               | `email.ts`              | Domain         |
| Service       | `{service}.ts`            | `table-generator.ts`    | Domain         |
| Error         | `{type}-error.ts`         | `schema-parse-error.ts` | Domain         |
| Use Case      | `{action}-{entity}.ts`    | `start-server.ts`       | Application    |
| Port          | `{service}.ts`            | `config-loader.ts`      | Application    |
| Service       | `{service}.ts`            | `error-handling.ts`     | Application    |
| Error         | `{type}-error.ts`         | `server-start-error.ts` | Application    |
| Service       | `{service}.ts`            | `server.ts`             | Infrastructure |
| Repository    | `{entity}-repository.ts`  | `user-repository.ts`    | Infrastructure |
| Adapter       | `{technology}.ts`         | `smtp.ts`, `s3.ts`      | Infrastructure |
| Layer         | `{layer}-layer.ts`        | `app-layer.ts`          | Infrastructure |
| UI Component  | `{component}.tsx`         | `button.tsx`            | Presentation   |
| Variants      | `{component}-variants.ts` | `button-variants.ts`    | Presentation   |
| Hook          | `use-{name}.ts`           | `use-mobile.ts`         | Presentation   |
| Utility       | `{utility}.ts`            | `cn.ts`                 | Presentation   |
| API Route     | `{route}.ts`              | `health.ts`             | Presentation   |
| Dynamic Route | `[{param}].ts`            | `[table].ts`            | Presentation   |
| Middleware    | `{middleware}.ts`         | `auth.ts`               | Presentation   |
| Unit Test     | `{source}.test.ts`        | `name.test.ts`          | Co-located     |
| E2E Test      | `{feature}.spec.ts`       | `name.spec.ts`          | specs/         |

### Only Exception (PascalCase)

| File Type      | Pattern           | Example               | Layer        |
| -------------- | ----------------- | --------------------- | ------------ |
| Page Component | `{Component}.tsx` | `DefaultHomePage.tsx` | Presentation |

---

## Migration Guide

### Identifying Files That Need Renaming

Run this command to find PascalCase files that should be kebab-case:

```bash
# Find PascalCase files that should be kebab-case (exclude page components)
find src -name "*.ts" -o -name "*.tsx" | \
  grep -v "/pages/" | \
  grep -E "^.*[A-Z].*\.(ts|tsx)$" | \
  grep -v ".test.ts" | \
  grep -v ".spec.ts"
```

### Renaming Strategy

**Step 1: Rename file to kebab-case**

```bash
# Example: Renaming a use case file
git mv src/application/use-cases/server/StartServer.ts \
       src/application/use-cases/server/start-server.ts
```

**Step 2: Update imports in consuming files**

```typescript
// Before
import { startServer } from '@/application/use-cases/server/StartServer'

// After
import { startServer } from '@/application/use-cases/server/start-server'
```

**Step 3: Run tests to verify**

```bash
bun run typecheck         # Type checking
bun test:unit            # Unit tests
bun test:e2e -- <file>   # E2E tests, scoped (.claude/rules/e2e-scope.md)
```

**Step 4: Commit the change**

```bash
git commit -m "refactor: rename StartServer.ts to start-server.ts"
```

### Batch Migration Script

For large-scale renames, use this script template:

```bash
#!/usr/bin/env bash
# rename-to-kebab-case.sh

# Convert PascalCase files to kebab-case (excluding pages/)
find src -type f \( -name "*.ts" -o -name "*.tsx" \) | \
  grep -v "/pages/" | \
  grep -v ".test.ts" | \
  grep -v ".spec.ts" | \
  while read file; do
    dir=$(dirname "$file")
    filename=$(basename "$file")
    base="${filename%.*}"
    ext="${filename##*.}"

    # Convert PascalCase to kebab-case
    new_name=$(echo "$base" | sed 's/\([A-Z]\)/-\1/g' | sed 's/^-//' | tr '[:upper:]' '[:lower:]')

    # Skip if already kebab-case
    if [ "$base" = "$new_name" ]; then
      continue
    fi

    new_file="$dir/$new_name.$ext"
    echo "Renaming: $file -> $new_file"
    git mv "$file" "$new_file"
  done

echo "✅ Migration complete. Run: bun run typecheck && bun test"
```

**Warning**: Always commit changes before running batch renames. Test thoroughly after migration.

---

## Enforcement

### ESLint Enforcement (eslint-plugin-check-file)

Sovrium uses `eslint-plugin-check-file` to automatically enforce file and folder naming conventions with pattern-specific rules.

**Configuration** (`eslint.config.ts` lines 329-387):

```typescript
// ==========================================
// STEP 1: Page Components (PascalCase exception)
// This rule MUST come BEFORE the general kebab-case rule
// ==========================================
{
  files: ['src/presentation/render/page/**/*.{ts,tsx}'],
  plugins: { 'check-file': checkFilePlugin },
  rules: {
    'check-file/filename-naming-convention': [
      'error',
      { '**/*.{ts,tsx}': 'PASCAL_CASE' },
      { ignoreMiddleExtensions: true }
    ]
  }
}

// ==========================================
// STEP 2: All other files (kebab-case with pattern specificity)
// ==========================================
{
  files: ['src/**/*.{ts,tsx,js,jsx}'],
  ignores: ['**/*.generated.{ts,tsx}'], // Generated files carry their generator's naming
  plugins: { 'check-file': checkFilePlugin },
  rules: {
    // File naming - Specific patterns checked BEFORE default
    'check-file/filename-naming-convention': [
      'error',
      {
        // The specific rows are GENERATED from `DIRECTORY_POLICY`
        // (`eslint/layout-policy.ts`) by `buildNamingConvention()`; this is what
        // they currently render to. Do not hand-edit the config — edit the policy.
        //
        // Note that `check-file` ANDs rather than first-match-wins: every entry
        // whose glob matches must also match the basename, so KEBAB_CASE composes
        // with each row instead of being overridden by it.
        'src/*.ts': '@(index)',
        'src/domain/errors/*.ts': '@(*-error|create-tagged-error|config-rejected|driver-failure|index)',
        'src/application/errors/*.ts': '@(*-error|index)',
        'src/infrastructure/layers/*.ts': '@(*-layer|index)',
        'src/infrastructure/database/repositories/*/*.ts': '@(*-repository-live)',
        'src/presentation/islands/*.{ts,tsx}': '@(*-island|client|island-client|island-registry|view-type-islands)',
        'src/presentation/islands/hooks/*.ts': '@(use-*|*-policy)',

        // DEFAULT (last for readability; the plugin evaluates all of them)
        '**/*.{ts,tsx,js,jsx}': 'KEBAB_CASE'
      },
      { ignoreMiddleExtensions: true }
    ],

    // Folder naming - kebab-case for src/ directories
    'check-file/folder-naming-convention': [
      'error',
      { 'src/**/': 'KEBAB_CASE' }
    ]
  }
}
```

**How it works:**

1. **Two-Stage Processing**:
   - First, page components are checked for PascalCase
   - Then, all other files are checked with pattern-specific rules

2. **Pattern Precedence** (specific → default):
   - Checks specific patterns first (errors, repositories, layers, variants, hooks)
   - Falls back to default kebab-case for files not matching specific patterns
   - Order matters: Specific patterns must come BEFORE the catch-all `KEBAB_CASE`

3. **Middle Extension Handling**:
   - `ignoreMiddleExtensions: true` means `.test`, `.spec`, `.config` are ignored
   - Example: `name.test.ts` validates only "name" (ignores ".test")
   - Example: `compiler.test.ts` validates only "compiler" (ignores ".test")

4. **Automatic Detection**:
   - ESLint errors on any file violating these rules
   - Runs during development (IDE integration) and CI/CD (pre-commit/GitHub Actions)

**Example Violations and Fixes:**

```bash
# ❌ VIOLATIONS (ESLint will error)
src/domain/models/app/AppName.ts
  → Fix: Rename to app-name.ts (default kebab-case)

src/application/use-cases/StartServer.ts
  → Fix: Rename to start-server.ts (default kebab-case)

src/presentation/render/page/Button.tsx
  → Fix: Rename to button.tsx (kebab-case, no exceptions)

src/domain/errors/InvalidConfig.ts
  → Fix: Rename to invalid-config-error.ts (requires the *-error shape)

src/infrastructure/database/repositories/tables/User.ts
  → Fix: Rename to user-repository-live.ts (requires the *-repository-live shape)

src/infrastructure/layers/App.ts
  → Fix: Rename to app-layer.ts (requires *-layer suffix)

src/presentation/islands/hooks/mobile.ts
  → Fix: Rename to use-mobile.ts (the hooks tier requires use-* or *-policy)

src/presentation/islands/helper.ts
  → Fix: the islands ROOT accepts only *-island.tsx and the four mount files;
         move it down a tier (parts/ → hooks/ → runtime/)

# ✅ CORRECT (ESLint will pass)
src/domain/models/app/name.ts                                       # kebab-case ✓
src/application/use-cases/server/start-server.ts                    # kebab-case ✓
src/presentation/render/page/dynamic-page.tsx                       # kebab-case ✓
src/domain/errors/config-rejected.ts                                # errors row ✓
src/infrastructure/database/repositories/tables/table-repository-live.ts  # *-repository-live ✓
src/infrastructure/layers/app-layer.ts                              # *-layer ✓
src/presentation/design/button-default-classes.ts                   # kebab-case ✓
src/presentation/islands/hooks/use-mobile.ts                        # use-* ✓
src/presentation/islands/auth-form/auth-form-island.tsx             # *-island ✓
```

**Running Lint Checks:**

```bash
bun run lint              # Check all files for violations
bun run lint --fix        # Auto-fix some violations (cannot rename files automatically)
```

**Note**: ESLint cannot automatically rename files. Developers must use `git mv` to rename files manually.

**Benefits:**

- **Automated Enforcement** - No manual review needed for file naming
- **Immediate Feedback** - ESLint errors appear in IDE during development
- **CI/CD Validation** - Pull requests automatically checked via GitHub Actions
- **Pattern-Specific Rules** - Different rules for errors, repositories, layers, variants, hooks
- **Consistent Codebase** - Zero naming convention violations

**Limitations:**

- **Cannot Auto-Rename** - ESLint cannot automatically rename files (must be done manually with `git mv`)
- **Pattern Coverage** - Some patterns (dynamic route brackets `[param].ts`) are not automatically enforced
- **Folder Scope** - Only `src/` folders enforced, not `specs/`, `scripts/`, `docs/`

### Pattern Matching Reference

**eslint-plugin-check-file Pattern Constants:**

| Pattern Constant | Meaning                 | Example Match               | Example Non-Match      |
| ---------------- | ----------------------- | --------------------------- | ---------------------- |
| `KEBAB_CASE`     | Lowercase with hyphens  | `start-server.ts` ✓         | `StartServer.ts` ❌    |
| `PASCAL_CASE`    | Each word capitalized   | `HomePage.tsx` ✓            | `homePage.tsx` ❌      |
| `*-error`        | Ends with `-error`      | `invalid-config-error.ts` ✓ | `invalid-config.ts` ❌ |
| `*-repository`   | Ends with `-repository` | `user-repository.ts` ✓      | `user-repo.ts` ❌      |
| `*-layer`        | Ends with `-layer`      | `app-layer.ts` ✓            | `app.ts` ❌            |
| `*-variants`     | Ends with `-variants`   | `button-variants.ts` ✓      | `button-styles.ts` ❌  |
| `use-*`          | Starts with `use-`      | `use-mobile.ts` ✓           | `mobile-hook.ts` ❌    |
| `*-hook`         | Ends with `-hook`       | `sidebar-hook.ts` ✓         | `use-sidebar.ts` ❌    |

**Pattern Precedence Order** (specific → default):

**There is no precedence, and assuming there is one is the commonest way to misread this
config.** `check-file` does NOT stop at the first matching glob: it evaluates EVERY entry
whose glob matches the path, and each one that matches must also match the basename. The
specific rows are therefore ANDed with `KEBAB_CASE`, not layered over it — a file in
`src/domain/errors/` must be kebab-case AND one of the shapes that row accepts.

The consequence worth internalising: a `require` list containing a catch-all makes the
whole row vacuous rather than permissive-in-one-place. `buildNamingConvention()` skips such
a row for exactly that reason, rather than emitting a pattern that reads as a rule and
enforces nothing.

**Example**: `src/domain/errors/config-rejected.ts`

- `**/*.{ts,tsx,js,jsx}` matches → basename must be KEBAB_CASE → ✓
- `src/domain/errors/*.ts` matches → basename must be one of
  `@(*-error|create-tagged-error|config-rejected|driver-failure|index)` → ✓
- Both pass, so the file is valid. Either failing is an error.

**Example**: A file named **src/domain/errors/invalid-config.ts** — which is why no such file exists

- Step 1 does NOT match: File is in `src/**/errors/` but does NOT end with `-error.ts` → ❌ Invalid
- ESLint error: "Files in src/\*\*/errors/ must end with -error.ts"

**Example**: File `src/application/use-cases/server/start-server.ts`

- Steps 1-6 do NOT match (file not in those directories)
- Step 7 (DEFAULT) applies: Must use `KEBAB_CASE` → ✓ Valid

**ignoreMiddleExtensions Behavior:**

When `ignoreMiddleExtensions: true`, the plugin ignores extensions before the final extension:

```
name.test.ts       → Checks: "name" (ignores ".test")
compiler.test.ts   → Checks: "compiler" (ignores ".test")
eslint.config.ts   → Checks: "eslint" (ignores ".config")
app.d.ts           → Checks: "app" (ignores ".d")
```

This allows:

- Unit test files: `name.test.ts` (validates "name" only)
- E2E test files: `name.spec.ts` (validates "name" only)
- Config files: `eslint.config.ts` (validates "eslint" only)
- Type declaration files: `global.d.ts` (validates "global" only)

Without this option, ESLint would try to validate "name.test" as a complete filename, which would fail kebab-case validation.

### TypeScript Path Aliases

TypeScript path aliases support naming conventions:

```json
// tsconfig.json
{
  "compilerOptions": {
    "paths": {
      "@/*": ["./src/*"],
      "@/domain/*": ["./src/domain/*"],
      "@/application/*": ["./src/application/*"],
      "@/infrastructure/*": ["./src/infrastructure/*"],
      "@/presentation/*": ["./src/presentation/*"]
    }
  }
}
```

**Benefits:**

- **Auto-import** - TypeScript suggests correct file names
- **Refactoring safety** - Rename detection across imports
- **Layer-aware imports** - Import paths reflect architecture

### IDE Configuration

Configure IDE to enforce naming patterns:

**VS Code** (`.vscode/settings.json`):

```json
{
  "files.exclude": {
    "**/*.test.ts": false,
    "**/*.spec.ts": false
  },
  "search.exclude": {
    "**/node_modules": true,
    "**/dist": true,
    "**/*.test.ts": false,
    "**/*.spec.ts": false
  },
  "explorer.fileNesting.patterns": {
    "*.ts": "${capture}.test.ts, ${capture}.spec.ts",
    "*.tsx": "${capture}.test.tsx"
  }
}
```

### CI/CD Validation

File naming conventions are automatically validated in CI/CD via ESLint:

```yaml
# .github/workflows/ci.yml
name: CI

on: [push, pull_request]

jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v1

      - name: Install dependencies
        run: bun install

      - name: Run ESLint (includes file naming validation)
        run: bun run lint
```

**How it works:**

1. **ESLint runs automatically** - `bun run lint` includes check-file plugin
2. **PR checks fail** - Any file naming violations block PR merge
3. **Clear error messages** - ESLint shows which files violate which patterns
4. **No custom scripts** - All validation handled by ESLint configuration

**Benefits:**

- Single source of truth (eslint.config.ts)
- No duplicate validation logic
- Same errors locally and in CI
- Automatic enforcement without custom scripts

---

## Related Documentation

- **Layer-Based Architecture** - `@docs/architecture/layer-based-architecture/13-file-structure.md`
- **Functional Programming** - `@docs/architecture/functional-programming.md`
- **Testing Strategy** - `@docs/architecture/testing-strategy.md`
- **ESLint Configuration** - `@docs/infrastructure/quality/eslint.md`
- **TypeScript Configuration** - `@docs/infrastructure/language/typescript.md`

---

## Summary

Sovrium's file naming conventions prioritize **simplicity** and **consistency**:

### The Two-Style System

**95% kebab-case** (default for everything):

- Domain: schemas, validators, services, errors
- Application: use cases, ports, services, errors
- Infrastructure: services, repositories, adapters, layers
- Presentation: UI components, hooks, utilities, routes, middleware

**5% PascalCase** (page components only):

- Presentation: page-level components (`DefaultHomePage.tsx`, `LoginPage.tsx`)

### Key Principles

✅ **File name ≠ export name** - `start-server.ts` can export `startServer` function
✅ **One case style** - kebab-case for 95% of files (minimal decision fatigue)
✅ **Clear exception** - PascalCase only for full-page components
✅ **Ecosystem aligned** - Matches web URLs, CLI tools, React hooks, npm packages
✅ **TypeScript-friendly** - Auto-import and refactoring support

### Quick Decision Tree

```
Is this a full-page React component?
  ├─ YES → Use PascalCase (HomePage.tsx)
  └─ NO  → Use kebab-case (everything else)
```

When in doubt, **use kebab-case**. It's the default for 95% of files.
