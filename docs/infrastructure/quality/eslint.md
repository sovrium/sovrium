# ESLint v10.15.0

> **The gate runs these rules through `bun lint` since ADR-159** ([`bun-lint.md`](./bun-lint.md)): ESLint itself runs only the three typed `functional/*` rules `bun lint` cannot, through `eslint/functional-typed.config.ts`. Everything below about the rules, the config tree and `eslint-suppressions.json` still holds; where it shows an `eslint` command line, the gate's is `bun run lint`.

## Overview

Static code analysis tool that catches bugs, enforces best practices, and maintains code quality beyond TypeScript's type system.

**Key Capabilities**:

- Logic error detection (unused variables, unreachable code, etc.)
- Functional programming enforcement (immutability, Effect.ts patterns)
- Layer-based architecture validation (eslint-plugin-boundaries)
- Database safety (Drizzle ORM WHERE clause enforcement)
- Code size/complexity limits
- Auto-fixing for many violations

**ESLint v9 Features**:

- Flat configuration system (`eslint.config.ts`)
- Improved TypeScript support (typescript-eslint 8.x — see package.json)
- Modular config structure (`eslint/*.config.ts`)

## ESLint vs Other Tools

| Tool                 | Purpose                     | What It Catches                                                       | Auto-Fix               | When to Run                       |
| -------------------- | --------------------------- | --------------------------------------------------------------------- | ---------------------- | --------------------------------- |
| **ESLint**           | Code quality & logic errors | Unused variables, logic bugs, anti-patterns, best practice violations | Partial (many rules)   | Before commits, during dev, CI/CD |
| **TypeScript (tsc)** | Type checking               | Type mismatches, missing properties, incorrect function calls         | No                     | Before commits, CI/CD             |
| **Prettier**         | Code formatting             | Style inconsistencies, formatting issues                              | Yes (full)             | Before commits, on save           |
| **Knip**             | Dead code detection         | Unused files, exports, dependencies                                   | Partial (exports only) | Weekly, before releases           |

## Why ESLint is Complementary

- **TypeScript**: Catches type errors (e.g., `string` assigned to `number`)
- **ESLint**: Catches logic errors (e.g., unused variable, unreachable code, `==` instead of `===`)
- **Prettier**: Formats code appearance (quotes, semicolons, indentation)
- **Together**: Comprehensive code quality (types + logic + style)

## Configuration Modules Quick Reference

| Module                 | Focus                | Key Rules                                                     | Details                                                                         |
| ---------------------- | -------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **size-limits**        | Code complexity      | max-lines (400), max-lines-per-function (50), complexity (10) | [Jump to section](#code-size-and-complexity-limits-eslintsize-limitsconfigts)   |
| **boundaries**         | Architecture layers  | domain/application/infrastructure/presentation isolation      | [Jump to section](#architectural-enforcement-critical)                          |
| **functional**         | FP patterns          | immutability, no-let, no-throw, prefer-map/filter             | [Jump to section](#functional-programming-enforcement-eslintfunctionalconfigts) |
| **drizzle**            | Database safety      | enforce-delete-with-where, enforce-update-with-where          | [Jump to section](#database-safety-rules-eslintdrizzleconfigts)                 |
| **security**           | CodeQL alert classes | no-partial-escape, no-dynamic-regexp, no-unguarded-navigation | [Jump to section](#security-rules-eslintsecurityconfigts)                       |
| **react**              | React 19             | hooks rules, discourage manual memoization                    | [Jump to section](#react-19-compiler-guidance-eslintreactconfigts)              |
| **typescript**         | TypeScript           | no-explicit-any, strict types                                 | See `eslint/typescript.config.ts`                                               |
| **testing**            | Test patterns        | .test.ts vs .spec.ts enforcement                              | See `eslint/testing.config.ts`                                                  |
| **import**             | Import order         | organization, no-duplicates                                   | See `eslint/import.config.ts`                                                   |
| **file-naming**        | Naming               | kebab-case files, PascalCase components                       | See `eslint/file-naming.config.ts`                                              |
| **nul-byte**           | Searchability        | no-raw-nul-byte (repo-wide)                                   | [Jump to section](#raw-nul-byte-ban-eslintnul-byteconfigts)                     |
| **vendor**             | Upstream sources     | no-vendor-import (repo-wide)                                  | See `eslint/vendor.config.ts`                                                   |
| **desktop**            | Engine and shell     | no-desktop-import (`src/`)                                    | See `eslint/desktop.config.ts`                                                  |
| **disable-directives** | Directive hygiene    | require-description, no-unlimited-disable (ratchet)           | [Jump to section](#ratchet-rules-frozen-baselines)                              |
| **type-assertions**    | Type safety          | no-double-assertion (ratchet)                                 | [Jump to section](#ratchet-rules-frozen-baselines)                              |
| **dialect**            | Dual-dialect SQL     | no-dialect-specific-sql, no-shared-db-in-transaction          | [Jump to section](#ratchet-rules-frozen-baselines)                              |

## Installation

```bash
bun add -d eslint @eslint/js typescript-eslint \
  eslint-plugin-boundaries eslint-plugin-drizzle \
  eslint-plugin-functional eslint-plugin-react \
  eslint-plugin-react-hooks eslint-plugin-react-refresh \
  eslint-plugin-unicorn eslint-import-resolver-typescript
```

## Commands

```bash
bun run lint              # Lint all files
bun run lint:fix          # Lint and auto-fix issues
bunx eslint src/          # Lint specific directory
bunx eslint . --fix       # Manual fix command
```

## The --fix Flag

### What --fix Automatically Corrects

- Unused imports and variables (removes them)
- Spacing and formatting issues (quotes, semicolons - though Prettier handles this better)
- Simple logic fixes (prefer `const` over `let`, sort imports, etc.)
- Most stylistic rules
- Array/object formatting issues
- Import/export ordering

### What --fix Cannot Fix

Requires manual intervention:

- Complex logic errors (infinite loops, incorrect conditionals)
- Missing error handling (try/catch blocks)
- Security vulnerabilities
- Type-related issues (those are TypeScript's domain)
- Architectural problems
- Performance issues requiring algorithmic changes

## Understanding ESLint Output

### Example Output

```bash
/Users/user/project/src/utils.ts
  10:7   error    'unusedVar' is defined but never used              @typescript-eslint/no-unused-vars
  15:3   warning  Unexpected console statement                       no-console
  22:5   error    'variable' is never reassigned. Use 'const'        prefer-const
  28:10  error    Expected '===' and instead saw '=='                eqeqeq

/Users/user/project/index.ts
  5:1    warning  Fast refresh only works when a file only exports components  react-refresh/only-export-components

✖ 5 problems (3 errors, 2 warnings)
  2 errors and 0 warnings potentially fixable with the `--fix` option.
```

### Addressing ESLint Findings

1. **Run with --fix first**: `bunx eslint . --fix` (auto-fixes many issues)
2. **Review remaining errors**: Read error messages and locate issues
3. **Fix manually**: Address logic errors and complex issues
4. **Re-run ESLint**: Verify all issues resolved: `bun run lint`
5. **Never ignore errors**: Fix root causes instead of using `// eslint-disable`

## Configuration Structure (Modular)

**Root**: `eslint.config.ts` composes all modules
**Modules**: `eslint/*.config.ts` - Focused, single-responsibility configs

```typescript
// eslint.config.ts
export default [
  ...baseConfig, // Base JavaScript/TypeScript rules
  ...typescriptConfig, // TypeScript-specific rules
  ...reactConfig, // React 19, hooks, refresh
  ...functionalConfig, // FP patterns (immutability, Effect.ts)
  ...importConfig, // Import/export organization
  ...unicornConfig, // Additional code quality rules
  ...fileNamingConfig, // File/folder naming conventions
  ...boundariesConfig, // Layer-based architecture enforcement
  ...drizzleConfig, // Database safety (WHERE clause required)
  ...sizeLimitsConfig, // Code size/complexity limits
  ...testingConfig, // Test file patterns, Bun Test vs Playwright
  ...infrastructureConfig, // Infrastructure file patterns
  ...securityConfig, // CodeQL alert classes (escaping, regex, navigation)
  ...scriptsConfig, // Scripts directory rules
  ...playwrightConfig, // E2E test rules
] as Linter.Config[]
```

### Module Responsibilities

| Module                           | Purpose                 | Key Rules                                                     |
| -------------------------------- | ----------------------- | ------------------------------------------------------------- |
| **base.config.ts**               | JavaScript fundamentals | no-unused-vars, eqeqeq, prefer-const                          |
| **typescript.config.ts**         | TypeScript rules        | no-explicit-any, no-unused-vars, strict types                 |
| **react.config.ts**              | React 19 patterns       | hooks rules, discourage manual memoization                    |
| **functional.config.ts**         | FP enforcement          | immutability, no-let, no-throw, prefer-map/filter             |
| **boundaries.config.ts**         | Architecture layers     | domain/application/infrastructure/presentation                |
| **drizzle.config.ts**            | Database safety         | enforce-delete-with-where, enforce-update-with-where          |
| **security.config.ts**           | CodeQL alert classes    | no-partial-escape, no-dynamic-regexp, no-unguarded-navigation |
| **disable-directives.config.ts** | Directive hygiene       | require-description, no-unlimited-disable                     |
| **type-assertions.config.ts**    | Type safety             | no-double-assertion                                           |
| **size-limits.config.ts**        | Code complexity         | max-lines, max-lines-per-function, complexity                 |
| **testing.config.ts**            | Test patterns           | .test.ts vs .spec.ts enforcement                              |
| **import.config.ts**             | Import organization     | import order, no-duplicates                                   |
| **file-naming.config.ts**        | Naming conventions      | kebab-case files, PascalCase components                       |

## Key Dependencies

- **eslint v10.15.0**: Core ESLint linter engine (exact pin)
- **@eslint/js v10**: ESLint's recommended JavaScript rules (flat config). v10's recommended set adds
  `preserve-caught-error` (a rethrown error must carry `{ cause }`) and `no-useless-assignment`
- **eslint-plugin-import-x**: replaced `eslint-plugin-import` with the ESLint 10 move (2026-10-05) —
  `eslint-plugin-import` 2.32 crashes on ESLint 10 (`sourceCode.getTokenOrCommentBefore is not a
function` in `import/order`). It is registered under the `import` namespace in
  `eslint/import.config.ts`, so every `import/*` rule key and `eslint-disable import/...` directive
  is unchanged; only its settings moved to `import-x/resolver` / `import-x/parsers`
- **@eslint-community/eslint-plugin-eslint-comments 4.8**: rules about `eslint-disable` directives
  themselves (`require-description` and friends, `eslint/disable-directives.config.ts`). Peer range
  admits ESLint 10; it brought `ignore@7` to the root of the tree (ESLint itself keeps its nested
  `ignore@5`)
- **eslint-plugin-unicorn 80** (exact pin, bumped together with ESLint): unicorn 66+ requires
  ESLint ≥ 10.4, so it moved with ESLint 10. Only a curated rule list is enabled
  (`eslint/unicorn.config.ts`, no preset), so new rules stay inert here. 80's breaking changes
  (Node ≥ 22.13; `no-async-promise-finally` dropped from the presets) touch nothing this config
  enables, and its three new rules are not enabled: a whole-repo `lint:cold` on ESLint 10.15 +
  unicorn 80 reported 0 messages (measured 2026-11-24). ESLint 10.15 moved its own matcher to
  `minimatch` 11 (nested under `eslint` and `@eslint/config-array`). 79's one breaking change
  (`no-top-level-side-effects` narrowed and dropped from the `unopinionated` preset) touches a rule
  this config does not enable, and its autofix/suggestion changes moved nothing: a whole-repo
  `lint:cold` on ESLint 10.14 + unicorn 79 reported 0 messages (measured 2026-10-31). ESLint 10.14
  disabled its own unicorn ecosystem test upstream (eslint/eslint#21462); no crash was observed
  here. 78's measurement (2026-10-23): 0 → 0 messages, suppressed directives unchanged at 34/24/5
- **typescript-eslint 8.x** (see package.json): TypeScript-specific rules and parser
- **globals**: Global variable definitions for different environments (browser, Node.js, Bun)

## typescript-eslint Integration

- Parses TypeScript syntax correctly (understands TS-specific features)
- Provides TypeScript-specific rules (e.g., `@typescript-eslint/no-unused-vars`)
- Type-aware linting rules that leverage TypeScript's type checker
- Replaces deprecated `@typescript-eslint/parser` and `@typescript-eslint/eslint-plugin`
- Unified package for better maintenance and compatibility

## Common ESLint Rules Enabled

| Rule                                 | What It Catches                    | Example                                                 |
| ------------------------------------ | ---------------------------------- | ------------------------------------------------------- |
| `no-unused-vars`                     | Variables declared but never used  | `const unused = 42` (remove it)                         |
| `no-undef`                           | Using undefined variables          | `console.log(undefinedVar)`                             |
| `no-unreachable`                     | Code after return/throw/break      | `return 1; console.log('never runs')`                   |
| `eqeqeq`                             | Using `==` instead of `===`        | `if (x == null)` (use `===`)                            |
| `no-console`                         | Console statements in production   | `console.log('debug')` (remove or use proper logging)   |
| `prefer-const`                       | Variables that could be `const`    | `let x = 5` (use `const` if never reassigned)           |
| `no-var`                             | Using `var` instead of `let/const` | `var x = 1` (use `let` or `const`)                      |
| `@typescript-eslint/no-explicit-any` | Using `any` type                   | `const x: any = 42` (use proper types)                  |
| `@typescript-eslint/no-unused-vars`  | TypeScript unused variables        | Catches unused function parameters, destructured values |

## Code Size and Complexity Limits (eslint/size-limits.config.ts)

ESLint enforces file size and function complexity limits to maintain readable, testable code. These rules prevent god objects and overly complex functions.

### Default Limits (All TypeScript Files)

| Metric                     | Limit | Level | Purpose                                |
| -------------------------- | ----- | ----- | -------------------------------------- |
| **max-lines**              | 400   | warn  | Prevent overly large files             |
| **max-lines-per-function** | 50    | warn  | Keep functions focused                 |
| **complexity**             | 10    | warn  | Cyclomatic complexity (branches/paths) |
| **max-depth**              | 4     | warn  | Prevent deeply nested code             |
| **max-params**             | 4     | warn  | Encourage object parameters            |
| **max-statements**         | 20    | warn  | Limit statements per function          |

**Note**: these defaults carry `skipBlankLines: true` and `skipComments: true`, so they count code lines only. An override replaces the whole options object, so an override that states only `max` counts comments and blank lines too. Two do for `max-lines-per-function`: the islands' `.tsx` files (`{ max: 60 }`) and `generate-static.ts` (`{ max: 100 }`). In an island, a long comment inside a component can fail the limit on its own: move it above the function.

### Configuration Files and Schemas (Relaxed)

```typescript
// Files: **/*.config.{ts,js,mjs,cjs}, src/domain/models/**/*.ts,
//        **/types/**/*.ts
{
  'max-lines': 800,                  // Schemas can be comprehensive
  'max-lines-per-function': 'off',   // Config objects can be large
  'max-statements': 'off'            // Config setup has many statements
}
```

**Rationale**: Configuration files and schema definitions are declarative. Large size doesn't indicate complexity.

### React Components (Strict)

```typescript
// Files: src/presentation/render/**/*.tsx
//        src/presentation/design/**/*.tsx
{
  'max-lines': 300,                  // ERROR if exceeded
  'max-lines-per-function': 60       // WARN if exceeded
}

// Three named exceptions, at the 400 they had before W6 widened the glob above:
// render/forms/{form-field-elements,form-renderer,form-runtime}.tsx
```

**Rationale**: UI components should be modular. Large components indicate poor separation of concerns.

The glob named the old `ui/` tree until W6 of the layout programme dissolved it — spelled
without a path here, because a backticked `src/…` in live prose is a promise that it
resolves, and `Path Reference Drift` reads it as one. Re-pointing it rather than deleting it is what kept ~110 components at the 300-line
ERROR instead of dropping them back to the 400-line default WARN, and the three
`render/forms/` renderers it newly reaches carry a named override at exactly the 400 they
were already held to — a ratchet preserved, not a relaxation granted.

### SSR/Page Generation Components — override DELETED

A block exempting `max-lines-per-function` and `complexity` for a `pages/utils/` directory
inside the old `ui/` tree stood here (named without a path, for the reason just above). W6 deleted it: that directory has
never existed on this tree, so the exemption governed nothing. An ESLint `files:` glob that
matches nothing raises nothing, ever — which is why a dead override reads as a live exemption
until somebody checks.

### Fully Exempted: Open-Ended Declarative Structures

```typescript
// Files: src/presentation/api/openapi/**/*.ts
//        src/presentation/api/*/openapi*.ts
//        src/domain/models/app/automations/actions/index.ts
{
  'max-lines': 'off'
}
```

**Rationale**: `max-lines` is a proxy for cognitive load, and cognitive load tracks
**coupling between lines**, not line count. A flat list of mutually independent
entries — one OpenAPI route, one automation action arm — costs the same to read at
entry 60 as at entry 6, because reading any one entry requires nothing from the
others. A cap buys nothing there and eventually costs a release.

**When `'off'` is the right tool rather than a bigger number.** All three must hold:

1. **The file is purely declarative** — no branching, no executable logic. Any logic
   belongs in a sibling module, where the normal caps still apply.
2. **It grows monotonically with the product surface** — one fixed-size entry per new
   feature, forever. Any number is then a dated trip-wire that stops some future
   feature on a toolchain question instead of a design one. Raising 800 → 900 only
   moves the date; it does not change the outcome.
3. **Splitting it would not help, or would actively hurt.** Verify this rather than
   assuming it — splitting is usually right, which is why the exception needs proof.

**Worked example — `automations/actions/index.ts`.** The hand-written `export type
Action` union mirrors the `Schema.Union` and gains ~15 lines per new operator. It
was capped at 800 (the `src/domain/models/**` schema cap) and hit the ceiling adding
the xlsx codec arms. Splitting it per action type fails test 3 twice over:

- `Action` is **mutually recursive** across action types (`path` → `PathBranch` →
  `Action`, `loop` → `Action`), so it is one recursive definition, not N independent
  modules. A per-type split yields an N-file type cycle.
- `action-union-parity.test.ts` — the guard that actually protects this file —
  recovers the union's arms by reading `index.ts` as **text** between two markers,
  because the `as Schema.Codec<Action, unknown>` cast makes the drift invisible to
  the type system. (That cast is load-bearing: without it `tsc` peaks at **4.3 GB**
  and still reports the union as unassignable.) Splitting would widen that parse from
  one file to N, adding a silent-failure mode — a split file quietly not read — that
  the guard's `> 50`-key anti-vacuity floor does not catch, since dropping one small
  action type keeps the count above 50 and misses no anchor key.

The correctness guarantee here is the parity test, not the line cap. Length never was
the risk; **drift between the two unions** is, and that is what is actually enforced.

### Temporary Overrides (TODO: Refactor)

```typescript
// Files: DynamicPage.tsx, component-renderer.tsx
{
  'max-lines': 'warn'  // Downgraded from error temporarily
}
```

**Action Required**: These files exceed 300 lines and need refactoring into smaller modules. Tracked in codebase-refactor-auditor findings.

### When You Hit a Limit

1. **Extract functions**: Break large functions into smaller, focused ones
2. **Extract modules**: Split large files into separate files by concern
3. **Extract components**: Break large React components into smaller ones
4. **Simplify logic**: Reduce cyclomatic complexity with early returns, guard clauses
5. **Use composition**: Build complex behavior from simple functions

**Anti-Pattern**: Disabling rules without refactoring. Fix root cause, don't hide the symptom.

## Architectural Enforcement (Critical)

ESLint enforces Sovrium's layer-based architecture automatically via **eslint-plugin-boundaries** (see `eslint/boundaries.config.ts`). This ensures dependency rules are followed at compile-time, preventing architectural violations.

### Layer Dependency Rules

```
Presentation → Application + Domain (NOT Infrastructure directly)
Application → Domain + Infrastructure
Domain → NOTHING (pure, self-contained)
Infrastructure → Domain
```

### Enforcement Configuration

**Full details**: See `eslint/boundaries.config.ts` for complete layer definitions and dependency rules.

**Layer Patterns**:

```typescript
// Simplified - Full config has granular sub-layers
'boundaries/elements': [
  { type: 'domain-model-*', pattern: 'src/domain/models/**/*' },
  { type: 'application-use-case-*', pattern: 'src/application/use-cases/**/*' },
  { type: 'infrastructure-*', pattern: 'src/infrastructure/**/*' },
  { type: 'presentation-*', pattern: 'src/presentation/**/*' }
]
```

**Key Feature**: Strict feature isolation within domain layer (table models ≠> page models).

### What Gets Caught

| Violation                         | Example                                                                      | Error Message                                                                        |
| --------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Presentation → Infrastructure** | `import { DatabaseRepo } from '@/infrastructure/db'` in React component      | "Presentation layer violation: Can only import from Application and Domain layers"   |
| **Domain → Any Layer**            | `import { UserRepo } from '@/application'` in domain model                   | "Domain layer violation: Domain must remain pure with zero external dependencies"    |
| **Application → Presentation**    | `import { Button } from '@/presentation/render/elements/button'` in use case | "Application layer violation: Can only import from Domain and Infrastructure layers" |
| **Infrastructure → Application**  | `import { CreateUserUseCase } from '@/application'` in repository            | "Infrastructure layer violation: Can only import from Domain layer"                  |

### Examples

```typescript
// ✅ CORRECT: Presentation → Application → Infrastructure
// src/presentation/render/elements/user-list.tsx
import { createUser } from '@/application/usecases/createUser' // OK: Presentation → Application
import type { User } from '@/domain/models/User' // OK: Presentation → Domain

// ❌ INCORRECT: Presentation → Infrastructure (bypassing Application)
// src/presentation/render/elements/user-list.tsx
import { UserRepository } from '@/infrastructure/repositories/UserRepository' // ERROR!
// Fix: Access UserRepository through Application layer use case

// ✅ CORRECT: Domain layer is pure
// src/domain/models/User.ts
export interface User {
  id: string
  email: string
}
// No imports - pure data structures and business logic only

// ❌ INCORRECT: Domain importing external dependencies
// src/domain/models/User.ts
import { Effect } from 'effect' // ERROR! Domain must be pure
import { validateEmail } from '@/infrastructure/validators' // ERROR!
// Fix: Keep Effect.ts in Application layer, validators in Domain as pure functions

// ✅ CORRECT: Infrastructure → Domain
// src/infrastructure/repositories/UserRepository.ts
import type { User } from '@/domain/models/User' // OK: Infrastructure → Domain
import { Effect } from 'effect' // OK: Effect is allowed in Infrastructure

// ✅ CORRECT: Application coordinates layers
// src/application/usecases/createUser.ts
import type { User } from '@/domain/models/User' // OK: Application → Domain
import { UserRepository } from '@/infrastructure/repositories/UserRepository' // OK: Application → Infrastructure
import { Effect } from 'effect' // OK: Effect is Application layer's coordination tool
```

### Why This Matters

- **Domain Purity**: Keeps business logic free from side effects, making it testable and portable
- **Prevents Coupling**: UI can't directly access database, ensuring proper abstraction
- **Enforces Patterns**: Dependency Inversion Principle enforced automatically
- **Catch Violations Early**: Architectural mistakes caught at lint time, not runtime

## Functional Programming Enforcement (eslint/functional.config.ts)

ESLint enforces functional programming patterns via **eslint-plugin-functional** to align with Effect.ts and immutability principles.

**Configuration**: See `eslint/functional.config.ts` for complete rule set.

### Immutability Rules

| Rule                                    | Enforcement | What It Catches                             |
| --------------------------------------- | ----------- | ------------------------------------------- |
| **`functional/prefer-immutable-types`** | `error`     | Mutable types (non-readonly arrays/objects) |
| **`functional/no-let`**                 | `error`     | Use of `let` (except in for-loop init)      |
| **`functional/immutable-data`**         | `error`     | Direct mutations of data structures         |
| **`no-param-reassign`**                 | `error`     | Reassigning function parameters             |

These run in full in `src/domain/` and `src/application/`. The imperative zones — `src/infrastructure/`, `src/cli/`, `src/presentation/api/`, `src/presentation/islands/` and `src/index.ts`, listed once as `IMPERATIVE_ZONES` in `eslint/infrastructure.config.ts` — run **none** of the `functional/*` rules; `presentation/render` runs all but `no-expression-statements`; `unicorn/no-null` is off outside domain; `ref.current = …` is exempt from `immutable-data` everywhere. The per-layer table and its rationale: `docs/architecture/functional-programming.md` → Scope by Layer.

**Read the level `functional/prefer-immutable-types` reports before fixing anything.**

- `Unknown` on many sites means a type upstream does not resolve. Fix the typecheck; adding `readonly` changes nothing.
- `Mutable` on many sites of a whole-repository lint, but not when the file is linted alone, means the plugin's process-wide type cache holds a wrong answer. Confirm by running the same lint with `NODE_ENV=test`, which switches that cache off. The usual cause is one explicit generic `Schema.Struct<…>` annotation: find it and narrow it.

### Array Mutation Prevention

ESLint blocks mutating array methods:

```typescript
// ❌ BLOCKED: Mutating array methods
const numbers = [1, 2, 3]
numbers.push(4) // ERROR: Use [...numbers, 4]
numbers.pop() // ERROR: Use numbers.slice(0, -1)
numbers.shift() // ERROR: Use numbers.slice(1)
numbers.unshift(0) // ERROR: Use [0, ...numbers]
numbers.splice(1, 1) // ERROR: Use array.slice() + spread
numbers.reverse() // ERROR: Use [...numbers].reverse()
numbers.sort() // ERROR: Use [...numbers].sort()

// ✅ CORRECT: Immutable patterns
const added = [...numbers, 4]
const removed = numbers.slice(0, -1)
const shifted = numbers.slice(1)
const prepended = [0, ...numbers]
const sorted = [...numbers].sort()
```

### Effect.ts Patterns

```typescript
// ❌ BLOCKED: No throw statements (use Effect error handling)
function riskyOperation() {
  if (error) throw new Error('Failed') // ERROR: functional/no-throw-statements
}

// ✅ CORRECT: Effect.ts error handling
import { Effect } from 'effect'

function riskyOperation() {
  return Effect.gen(function* () {
    if (error) return yield* Effect.fail(new Error('Failed'))
    return yield* Effect.succeed(result)
  })
}

// ❌ BLOCKED: Avoid Effect.runSync in business logic
import { runSync } from 'effect' // ERROR: no-restricted-imports

// ✅ CORRECT: Use Effect.runPromise or Context/Layer
const result = await Effect.runPromise(program)
```

### Functional Loops

```typescript
// ⚠️ WARNING: Prefer functional alternatives
for (const item of items) {
  // WARN: functional/no-loop-statements
  process(item)
}

// ✅ PREFERRED: Functional transformations
items.forEach(process)
items.map(transform)
items.filter(predicate)
items.reduce(accumulate, initial)
```

### Why This Matters

- **Predictability**: Immutable code is easier to reason about and debug
- **Effect.ts Alignment**: Functional patterns work seamlessly with Effect.ts
- **Testability**: Pure functions with no side effects are trivial to test
- **Concurrency Safety**: Immutable data structures prevent race conditions

## Database Safety Rules (eslint/drizzle.config.ts)

ESLint enforces **WHERE clause requirements** on database operations via **eslint-plugin-drizzle** to prevent catastrophic mass operations.

**Configuration**: See `eslint/drizzle.config.ts` for complete rule set.

### Enforced Rules

| Rule                                    | Enforcement | Protection                                           |
| --------------------------------------- | ----------- | ---------------------------------------------------- |
| **`drizzle/enforce-delete-with-where`** | `error`     | Prevents `DELETE FROM table` without WHERE clause    |
| **`drizzle/enforce-update-with-where`** | `error`     | Prevents `UPDATE table SET ...` without WHERE clause |

`enforce-delete-with-where` is given `drizzleObjectName` (`DRIZZLE_HANDLE_NAMES` in `eslint/drizzle.config.ts`, today `db` and `tx`), so it fires on a Drizzle handle only — `map.delete(k)` or a port's `repo.delete(id)` no longer needs a disable comment. A Drizzle handle bound to any other name is NOT checked: add the name to the list. `enforce-update-with-where` keeps the unrestricted default, because its matcher already requires a `.update(...).set(...)` chain.

### What Gets Caught

```typescript
import { db } from '@/infrastructure/database'
import { users } from '@/infrastructure/database/schema'
import { eq } from 'drizzle-orm'

// ❌ BLOCKED: Mass delete (deletes ALL users)
await db.delete(users) // ERROR: drizzle/enforce-delete-with-where
// This would delete EVERY user in the database!

// ✅ CORRECT: Delete with WHERE clause
await db.delete(users).where(eq(users.id, userId))

// ❌ BLOCKED: Mass update (updates ALL users)
await db.update(users).set({ active: false }) // ERROR: drizzle/enforce-update-with-where
// This would deactivate EVERY user!

// ✅ CORRECT: Update with WHERE clause
await db.update(users).set({ active: false }).where(eq(users.id, userId))

// ✅ CORRECT: Intentional mass operations (explicit)
// If you genuinely need to affect all rows, use a comment to acknowledge:
// eslint-disable-next-line drizzle/enforce-delete-with-where
await db.delete(users) // Intentional: Clearing test data
```

### Real-World Protection

```typescript
// Scenario: Delete a user's sessions
// ❌ DANGEROUS: Easy to forget WHERE clause
async function clearUserSessions(userId: string) {
  // Typo or copy-paste error - would delete ALL sessions!
  await db.delete(sessions) // BLOCKED by ESLint!
}

// ✅ SAFE: ESLint forces WHERE clause
async function clearUserSessions(userId: string) {
  await db.delete(sessions).where(eq(sessions.userId, userId))
}
```

### Why This Matters

- **Prevents Data Loss**: Catch accidental mass deletes before they reach production
- **Safety Net**: Even experienced developers make copy-paste errors
- **Explicit Intent**: Forces developers to consciously decide on operation scope
- **Production Safety**: Critical for protecting customer data

## Security Rules (eslint/security.config.ts)

The in-repo half of the GitHub code-scanning loop: each rule holds a **class** of
defect at the line where it would be written.

| Rule                                    | Scope                                    | Severity               | Closes                                                                                                         |
| --------------------------------------- | ---------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| `sovrium/no-partial-escape`             | `src/`, `scripts/`, `packages/`          | `error`, no baseline   | `js/incomplete-sanitization`                                                                                   |
| `sovrium/no-dynamic-regexp`             | `src/`, `scripts/`                       | `error`, no baseline   | `js/regex-injection`                                                                                           |
| `sovrium/no-unguarded-navigation`       | `src/presentation/`                      | `error`, **baselined** | `js/xss-through-dom`                                                                                           |
| `sovrium/no-raw-request-body`           | `src/presentation/api/` minus `runtime/` | `error`, **baselined** | S4 (unvalidated request body) — not a CodeQL class                                                             |
| `sovrium/no-local-html-escaper`         | `src/` minus `domain/kernel/sanitize/`   | `error`, no baseline   | Private HTML escapers that disagree                                                                            |
| `sovrium/no-authorised-query-assertion` | `src/` minus `outside-query-brand.ts`    | `error`, no baseline   | An outside-table query branded without the permission compiler's verdict                                       |
| `sovrium/no-unsanctioned-socket-client` | `src/` minus the listed diallers         | `error`, no baseline   | A database or shell socket client (`bun` `SQL`, `ssh2`/`basic-ftp`/`pg` `Client`) dialling an unjudged address |
| `sovrium/no-bare-uri-decode`            | `src/presentation/api/`                  | `error`, no baseline   | A `decodeURIComponent` in a route: decode through `decodeRecordId`                                             |

The socket-client
rule's exceptions in `eslint/security.config.ts` are the modules that dial on
purpose (the app's own database, the connection sessions, an outside table's
client, the operator's import source); each `new SQL` among them is also a row of
the outbound request census (`src/infrastructure/egress/outbound-request-census.test.ts`).

**`no-partial-escape`** bans `.replace(/<char>/g, '\\<char>')` — escaping one
character with a backslash while leaving the backslash itself live. Exempt when
the matched character IS the backslash, or when an earlier link of the same call
chain already doubled it (so a correct three-step escape stays silent). Steers to
`escapeLikeMetacharacters`, `escapeMarkdownTableCell`, or `escapeRegExp`.

**`no-dynamic-regexp`** bans compiling a `RegExp` from a value that is not a
literal, a template, a `.source`, or escaped. Template literals are deliberately
treated as inert: ~60 sites interpolate config-authored data into a pattern and
none is the alert class, so flagging them would earn a repo-wide disable. Escaping
is recognised by SHAPE (`.replace(..., '\\$&')`) as well as by name, which keeps
the `scripts/**` escaper copies covered while they still carry local names.

**`no-local-html-escaper`** reports a function — or a module-level map — whose own
text holds both `'&amp;'` and `'&lt;'`: a private copy of `escapeHtmlText` /
`escapeHtmlDoubleQuotedAttribute` / `escapeHtmlAttribute`
(`src/domain/kernel/sanitize/html-escaping.ts`). Decoders match too. Deliberate
mappers (XML grammars, React's `&#x27;` attribute codec, decoders with no canonical
twin yet) are listed in `HTML_ESCAPER_ALLOWANCES` in `eslint/security.config.ts` by
file AND name with a written reason; a second escaper in an allowed file still
reports, and an entry that matches nothing reports as stale.

**`no-unguarded-navigation`** requires `location.assign` / `location.replace` /
`location.href =` / `window.open(url, …)` to receive a value that went through
one of the three canonical checks in `@/domain/kernel/url/`: `toSafeRedirectPath`
for an app-internal target that must stay same-origin, `toSafeAssetUrl` where
an external `http(s)` destination is legitimate, or `toSafeContactAddress` for a
`mailto:` or `tel:` address handed to the reader's own program (one caller,
`islands/runtime/follow-contact.ts`, which is also a named
`DOCUMENT_LOAD_EXCEPTIONS` row of `no-document-reload`: no document loads). The proof is the call inline or a
plain same-file `const name = check(x)` — a `let`, a destructured binding, a
`?? raw` fallthrough or a wrapped value is reported. Baselined because each old
site needs its own judgement; a NEW unguarded sink fails immediately.

### Two things to know before touching this file

**These are custom `sovrium/*` rules, and converting one to a
`no-restricted-syntax` selector would silently disable it.** That rule is declared
six times across `eslint/`, and flat config is last-write-wins per file:

| Config                            | Value for `no-restricted-syntax`           |
| --------------------------------- | ------------------------------------------ |
| `eslint/typescript.config.ts`     | `error` (array-mutation selectors)         |
| `eslint/react.config.ts`          | `warn` — **replaces** the above for `.tsx` |
| `eslint/ui-components.config.ts`  | `warn` — replaces it again                 |
| `eslint/infrastructure.config.ts` | `warn` (use-case organisation hint)        |
| `eslint/scripts.config.ts`        | **`off`** for `scripts/**`                 |
| `eslint/testing.config.ts`        | **`off`** for tests and specs              |

A selector would therefore not run on `scripts/**`, nor on `.tsx` islands.

**No new plugin dependency.** `eslint-plugin-security`'s
`detect-non-literal-regexp` flags ~70 sites here. `eslint-plugin-sonarjs` is
already installed and was checked rule by rule — it has nothing for
user-input-into-RegExp; `slow-regex`, `super-linear-regex` and `regex-complexity`
all analyse LITERAL patterns for backtracking shape, which is a different question.

### How a CodeQL fix is verified

CodeQL runs on GitHub, after a push. A fix is verified by its next analysis, and a
release is gated on the last analysis of `main` by
`scripts/quality/check-code-scanning-alerts.ts`.

## Raw NUL Byte Ban (eslint/nul-byte.config.ts)

`sovrium/no-raw-nul-byte` fails on a raw NUL byte (U+0000) in the source text of
any linted file. `error`, repo-wide, **no exemption list**.

It exists because a NUL is invisible and contagious, and because of what it does
to the tools that read the file afterwards rather than to the file itself:

- **`rg` and `grep` classify a NUL-bearing file as BINARY and stop reporting
  matches in it.** A 10,500-line source went silent to every later search, so a
  grep over the repository returned a confidently WRONG answer instead of an
  error — the worst failure shape a search tool has, being indistinguishable
  from "no matches". Five tracked sources carried one before the tree was swept.
- Editors and diff views render it as nothing, so review cannot catch it.
- Nothing else in the toolchain reports it: `tsc` accepts a NUL inside a string
  literal, Prettier round-trips it, and the drift gates read the same bytes
  through the same search tools that go quiet. The lint pass is the only stage
  that reads every source file as TEXT and has somewhere to put a finding.

**What it matches**: the raw byte in a file that PARSES — inside string
literals, inside line and block comments, inside doc-comment prose. It does
**not** match the two-character escape sequence, which is readable, reviewable
source that legitimately produces a NUL at runtime; only the invisible byte is
the defect.

**Scope boundary**: a NUL in CODE position is not valid TypeScript, so the
parser rejects the file and no rule runs on it. That surfaces as a fatal parse
error instead — still a loud lint failure, just a different message — so the
byte cannot slip through either way. `eslint/rules/no-raw-nul-byte.test.ts`
asserts that split rather than assuming it.

**No exemption list, and none is needed.** The tree holds no
deliberate NUL: the rule's test builds the byte at runtime.

> **Writing a test or fixture for this rule**: build the byte with
> `String.fromCharCode(0)`, never as a backslash escape. Typing the escape
> through an editing tool has twice landed a RAW NUL on disk — including inside
> prose — which reintroduces the exact defect, and then hides it. Finish by
> checking every file touched: `perl -ne 'exit 1 if /\x00/' <file>`.

## Ratchet Rules (frozen baselines)

Rules whose existing violations are grandfathered in `eslint-suppressions.json`,
so a NEW violation fails while the backlog drains. The suppressions file is
keyed by file + rule id + **count**: adding one more violation to a file that
already has frozen sites exceeds the count, and ESLint then reports **every**
site of that rule in the file, not just the new one.

| Rule                                                    | Config                                | Scope                                                  |
| ------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------ |
| `@eslint-community/eslint-comments/require-description` | `eslint/disable-directives.config.ts` | every linted file except `**/*.generated.ts`           |
| `sovrium/no-double-assertion`                           | `eslint/type-assertions.config.ts`    | `src/**` minus tests and generated files               |
| `sovrium/no-raw-request-body`                           | `eslint/security.config.ts`           | `src/presentation/api/**` minus `runtime/**` and tests |
| `sovrium/no-shared-db-in-transaction`                   | `eslint/dialect.config.ts`            | `src/**` minus tests                                   |
| `sovrium/no-vacuous-assertion`                          | `eslint/playwright.config.ts`         | `specs/**`                                             |
| `sovrium/no-response-body-in-listener`                  | `eslint/playwright.config.ts`         | `specs/**`                                             |
| `sovrium/no-unguarded-navigation`                       | `eslint/security.config.ts`           | `src/presentation/**`                                  |
| `sovrium/no-wildcard-test-listener`                     | `eslint/testing.config.ts`            | unit tests in `src/`, `scripts/`, `specs/`; `specs/**` |

Read a count off `eslint-suppressions.json`.

**`no-wildcard-test-listener`** (2026-12-11) — a test's server names the address it binds:
`Bun.serve`/`Bun.listen` options with no `hostname`, and Node's `listen(0)` or `listen(0, cb)`,
bind every address, and the ephemeral port the kernel hands such a server can be one another
process holds on `127.0.0.1` alone; the test's request to `127.0.0.1:<port>` then reaches that
process (a unit test failed under load for a week that way). Fix: `hostname: '127.0.0.1'`, or
`.listen(0, '127.0.0.1', cb)`. An explicit wildcard (`'::'`, `'0.0.0.0'`) and an options object
built elsewhere are not reported: the rule cannot tell a deliberate one from a mistake.

**`require-description`** (plus `no-unlimited-disable`, `no-unused-enable`,
`no-aggregating-enable`, `no-duplicate-disable`, all at zero sites) — every
`eslint-disable*` directive carries ` -- <reason>`. A reason written on the line
ABOVE the directive does not count; the rule cannot read it, and draining a
site means moving that reason onto the directive. Generated files are exempt:
generators stamp a blanket `/* eslint-disable */` on data that its own drift
gate byte-checks. A directive cannot exempt itself, so this backlog could only be
baselined in the suppressions file, which is applied after linting and does not
care that the report sits on a comment (verified: frozen, green; one new
undescribed directive in a frozen file, red). `no-unused-disable` is not enabled
because `reportUnusedDisableDirectives: 'error'` in `eslint/base.config.ts`
already does it natively.

**`no-double-assertion`** — `x as unknown as T` (and `<T><unknown>x`). A single
`as` is checked by TS2352; routing through `unknown` switches that check off, so
the pair asserts any type onto any value. Replace with a Schema decode, a type
guard, or a corrected declaration. Tests are out of scope: forging an ill-typed
fixture is the legitimate use.

**`no-raw-request-body`** — `c.req.json()`, `parseBody()`, `formData()` (and the
same on `c.req.raw`) in a route. The body must be decoded by
`src/presentation/api/runtime/` (`effect-validator.ts`, `validate-request.ts`)
against an Effect Schema. `text()`, `arrayBuffer()` and `blob()` are **outside
the rule's vocabulary on purpose** — an inbound webhook must hash the exact bytes
to verify its HMAC signature before anything parses them, and a signed-URL upload
streams binary. That is a documented allowance, not frozen debt: a baseline
entry that can never drain is an allowance pretending to be a backlog.

**`no-shared-db-in-transaction`** — inside the inline callback of
`X.transaction(cb)` / `withTransaction(X, cb, …)`, a reference to `X`, to an
imported `db`, or to the imported `Database` service (`yield* Database` is the
same shared client). A statement on the shared handle is outside the
transaction: on PostgreSQL it misses the uncommitted writes and survives the
rollback; on SQLite, once shared-handle statements wait while a transaction is
open, it waits on its own transaction and the request deadlocks on that dialect
only. **It sees the DIRECT form only.** The two violations found in practice were
INDIRECT — a body calling a helper (`logActivity`) that uses `db` internally — and
no lexical rule can see that; its test pins the blind spot. The guard for the
indirect form has to be a runtime one: in dev and test, have the SQLite
serialisation gate name any statement that waited behind an open transaction for
longer than a threshold (with the waiting statement's stack), so the
self-deadlock surfaces as a named failure instead of a hung request. Until that
exists, the rule is a floor, not a proof.

### Draining a ratchet

After a wave fixes sites, shrink the baseline to what remains — the baseline only
ever moves down:

```bash
bun run lint:prune-suppressions   # eslint . --prune-suppressions, with the 12 GB heap
bun fmt eslint-suppressions.json
git diff --stat eslint-suppressions.json   # only decreases and deleted entries
```

`--prune-suppressions` lints the whole tree with the real config and rewrites
the file with the counts that still occur; it never raises a count or adds an
entry (only `--suppress-rule` / `--suppress-all` do that, and those are for
introducing a rule, never for a wave). Commit the shrunk file with the fixes that
caused it. On a branch, keep only the rows of files your change touched: the prune also
lowers rows for files others may be editing (`docs/architecture/quality-gates.md`, the
note on baselines and branches).

`--pass-on-unpruned-suppressions` is what lets a wave land **before** the prune:
`bun run lint` and the quality gate pass it, so a file whose real count dropped
below its frozen count is green rather than failing on "suppressions left that
do not occur anymore". The cost is that an unpruned baseline keeps headroom — a
file frozen at 4 that now has 2 will silently accept 2 new violations until
someone prunes. So prune in the SAME change-set as the drain, and never treat a
green gate as proof that the baseline is tight. A plain
`eslint . --max-warnings 0` (without the flag) fails on stale entries and is
the check that it is.

### Sweeping unused directives after a scoping change

Widening a rule's off-zone turns every `eslint-disable` it made redundant into
an `Unused eslint-disable directive` error. `eslint --fix --fix-type directive`
CRASHES on ESLint 10.12 with this config, and `bun run lint --no-cache` is
unusable for the sweep — call `./node_modules/.bin/eslint` directly:

1. `eslint . --pass-on-unpruned-suppressions -f json -o report.json`.
2. Apply every message with `ruleId: null` and a `fix`, per file, in DESCENDING
   offset order. Two fixes inside one directive (two unused rules in one
   comment) overlap by their `, ` separator — apply one and leave the other for
   the next pass, exactly as ESLint's own fixer would.
3. A whole-directive fix leaves ONE SPACE: delete the line if it is now
   whitespace-only or a bare JSX `{ }`.
4. Re-lint the touched files and repeat: removed `eslint-disable`s orphan their
   `/* eslint-enable */`, which appear only on the second pass.
5. Format the touched files (`bun fmt <files>`), then PROVE the change is comment-only on the AST
   (node kind + leaf text, HEAD vs worktree, skipping `ParenthesizedExpression`,
   empty `JsxExpression` and whitespace-only `JsxText`) — a line diff is not a
   proof once the formatter re-wraps a signature whose directive vanished.
6. Comment words are Tailwind candidates: run `bun run build:css-assets`, or
   `Generated Assets Drift` goes red.

## React 19 Compiler Guidance (eslint/react.config.ts)

ESLint provides **warnings** (not errors) to guide developers away from manual memoization, since React 19 Compiler handles optimizations automatically.

**Configuration**: See `eslint/react.config.ts` for complete rule set.

### What React 19 Compiler Does

- **Automatic memoization**: Components and values are memoized without `useMemo`
- **Callback stabilization**: Callbacks are stable without `useCallback`
- **Smart re-renders**: React.memo is rarely needed

### ESLint Warnings

```typescript
// ⚠️ WARNING: Discouraged patterns (React 19 Compiler handles these)
import { useMemo, useCallback, memo } from 'react'

// WARN: "React 19 Compiler handles memoization automatically"
const expensiveValue = useMemo(() => computeValue(data), [data])

// WARN: "React 19 Compiler stabilizes callbacks automatically"
const handleClick = useCallback(() => onClick(id), [onClick, id])

// WARN: "React 19 Compiler optimizes re-renders automatically"
const MemoizedComponent = memo(Component)
```

### When Manual Memoization Is Still OK

ESLint **warns** but doesn't block. Manual memoization is acceptable for:

1. **Expensive computations** (>100ms):

   ```typescript
   // OK: Genuinely expensive operation
   const factorial = useMemo(() => {
     return calculateFactorial(largeNumber) // Takes 200ms
   }, [largeNumber])
   ```

2. **Memoized child components** (rare):

   ```typescript
   // OK: Passing callback to manually memoized child
   const MemoizedChild = memo(ExpensiveChild)
   const callback = useCallback(() => action(), []) // Prevents child re-render
   <MemoizedChild onAction={callback} />
   ```

3. **Identity-dependent hooks** (e.g., `useEffect` deps):
   ```typescript
   // OK: useEffect depends on object/array identity
   const options = useMemo(() => ({ sort: 'asc' }), [])
   useEffect(() => fetchData(options), [options])
   ```

### Default Approach

```typescript
// ✅ PREFERRED: Trust React 19 Compiler
function UserProfile({ user }) {
  // No useMemo needed - compiler handles it
  const displayName = `${user.firstName} ${user.lastName}`

  // No useCallback needed - compiler stabilizes it
  const handleUpdate = () => updateUser(user.id)

  // No memo needed - compiler optimizes re-renders
  return (
    <div onClick={handleUpdate}>
      {displayName}
    </div>
  )
}
```

### Why This Matters

- **Cleaner Code**: Removes boilerplate memoization code
- **Better Performance**: Compiler's optimizations often outperform manual memoization
- **Less Maintenance**: No need to manage dependency arrays
- **Modern Patterns**: Align with React 19 best practices

## ESLint Catches (Examples TypeScript Misses)

```typescript
// 1. Unused variables (ESLint: error, TypeScript: optional)
const unusedVariable = 42 // ESLint: Remove this
const { used, unused } = obj // ESLint: Remove 'unused'

// 2. Logic errors TypeScript allows
if (x == null) {
} // ESLint: Use === instead of ==
return value
console.log('unreachable') // ESLint: Unreachable code

// 3. Anti-patterns TypeScript doesn't care about
var oldStyle = 1 // ESLint: Use let/const
let neverReassigned = 2 // ESLint: Use const

// 4. Code quality issues
console.log('debug') // ESLint: Remove console in production
if (true) {
  doSomething()
} // ESLint: Constant condition

// 5. Best practices
const obj: any = {} // ESLint: Avoid 'any', use proper types
```

## Integration with Bun

- Command: `bun run lint` (runs `eslint .`)
- Execution: ESLint runs via Bun runtime (native TypeScript support)
- Speed: Fast analysis leveraging Bun's performance
- Compatibility: Works seamlessly with Bun's module resolution

## When to Run ESLint

1. **During Development** (recommended):

   ```bash
   bunx eslint . --fix  # Auto-fix on the fly
   ```

2. **Before Committing** (critical):

   ```bash
   bun run lint  # Part of pre-commit checklist
   ```

3. **In CI/CD Pipeline** (critical):

   ```bash
   bun run lint  # Fail builds if linting errors exist
   ```

4. **After Dependency Updates** (recommended):

   ```bash
   bun run lint  # Verify no new linting issues
   ```

5. **Before Code Reviews** (helpful):
   ```bash
   bunx eslint . --fix  # Clean up before submitting PR
   ```

## IDE Integration

### VS Code (ESLint Extension)

1. Install "ESLint" extension by Microsoft
2. Add to `.vscode/settings.json`:

```json
{
  "eslint.enable": true,
  "eslint.format.enable": false, // Prettier handles formatting
  "eslint.lintTask.enable": true,
  "editor.codeActionsOnSave": {
    "source.fixAll.eslint": true
  },
  "[typescript]": {
    "editor.defaultFormatter": "esbenp.prettier-vscode"
  }
}
```

- Linting errors appear as squiggles in editor
- Auto-fix on save (if configured)
- Uses project's eslint.config.ts automatically

### WebStorm/IntelliJ IDEA

1. Go to Settings > Languages & Frameworks > JavaScript > Code Quality Tools > ESLint
2. Enable "Automatic ESLint configuration"
3. Check "Run eslint --fix on save"
4. ESLint errors highlighted inline
5. Quick-fixes available via Alt+Enter

### Vim/Neovim (via ALE or coc-eslint)

```vim
" Using ALE (Asynchronous Lint Engine)
let g:ale_linters = {'typescript': ['eslint']}
let g:ale_fixers = {'typescript': ['eslint']}
let g:ale_fix_on_save = 1

" Or using coc-eslint
:CocInstall coc-eslint
```

## Performance Considerations

- ESLint analyzes entire codebase (can be slow on large projects)
- Type-aware rules are slower (leverage TypeScript's type checker)
- First run builds cache, subsequent runs are faster
- Use `--cache` flag to speed up: `bunx eslint . --cache`
- Use `--max-warnings 0` in CI to fail on warnings

## ESLint vs TypeScript Comparison

```typescript
// TypeScript CATCHES:
const num: number = 'text' // Type error
interface User {
  name: string
}
const user: User = {} // Missing property

// TypeScript ALLOWS (ESLint CATCHES):
const unused = 42 // Unused variable
if (x == null) {
} // Using == instead of ===
var oldStyle = 1 // Using var
let neverChanged = 2 // Should be const

// BOTH CATCH:
undefinedVariable // TypeScript: Cannot find name, ESLint: no-undef

// NEITHER CATCH (logic bugs):
if ((x = 10)) {
} // Assignment in condition (ESLint: no-cond-assign catches this!)
```

## Configuration Customization

### Adding Custom Rules

**Approach 1**: Add to existing module in `eslint/*.config.ts`

```typescript
// eslint/typescript.config.ts - Add TypeScript-specific rule
export default [
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-floating-promises': 'error', // Add new rule
    },
  },
] satisfies Linter.Config[]
```

**Approach 2**: Create new module for project-specific rules

```typescript
// eslint/custom.config.ts
export default [
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-console': 'warn',
      'prefer-const': 'error',
    },
  },
] satisfies Linter.Config[]

// eslint.config.ts - Import and compose
import customConfig from './eslint/custom.config'
export default [
  ...baseConfig,
  // ... other configs
  ...customConfig, // Add at end
] as Linter.Config[]
```

**Prove the rule is live.** A rule that reports nothing may never have run: a `.ts` file that no `files:` glob covers is not linted at all. Give the block a glob that covers it, then add a violation the rule must report and watch it fail. A unit test of the configuration builds its instance with `untypedEslint` (`eslint/untyped-eslint.ts`); a plain `new ESLint` loads the whole typed program.

### Modular Configuration Benefits

1. **Single Responsibility**: Each module focuses on one concern
2. **Easy Navigation**: Find rules by category (React, FP, boundaries, etc.)
3. **Maintainability**: Update rules without touching unrelated configs
4. **Testability**: Each module can be tested independently
5. **Reusability**: Modules can be shared across projects

## Ignoring Files

Flat config has no `.eslintignore`: the global `ignores` live in the first block of
`eslint/base.config.ts`. Since 2026-10-29 that list includes every `**/*.generated.ts` — a
generator's output is held by its own drift gate, and the two embedded payloads alone cost
~16 s of every cold lint. A per-block exemption for a generated file is therefore dead, and
`ESLint Files Liveness` fails it.

## Rule Proposals (report-only)

A `sovrium/*` rule written ahead of the wave that drains its backlog is a PROPOSAL: registered
in `eslint/rules/plugin.ts`, unit-tested, and enabled by no config in `eslint.config.ts`.
`warn` is not an option for it — `bun run lint` runs `--max-warnings 0`, and
`eslint-suppressions.json` freezes errors only.

|               |                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rows          | `eslint/rule-proposals.ts` — scope, audit finding, flip wave, destination config                                                                 |
| Census        | `bun run lint:proposals` (`--all` for every site, `sovrium/<rule>` for one), always exit 0                                                       |
| Census config | `eslint/rule-proposals.config.ts`, loaded by ESLint at run time (untyped parser, ~8 s)                                                           |
| Flip          | move the row into its destination config at `error`, delete the row; `eslint/rule-proposals.test.ts` fails a row the real config already enables |

Read the counts off the census, never off this page.

## Troubleshooting

### ESLint reports too many errors

- Run `bunx eslint . --fix` first to auto-fix simple issues
- Review and adjust rule severity in eslint.config.ts
- Focus on errors first, then warnings

### ESLint conflicts with Prettier

- Ensure Prettier runs after ESLint
- ESLint handles logic, Prettier handles formatting
- Don't enable ESLint formatting rules that conflict with Prettier

### ESLint is too slow

- Use `--cache` flag: `bunx eslint . --cache`
- Lint specific directories during development: `bunx eslint src/`
- Run full lint only in CI/CD

### False Positives

- Use inline comments sparingly: `// eslint-disable-next-line rule-name`
- Configure rules in eslint.config.ts rather than disabling everywhere
- Document why rules are disabled

## Best Practices

1. **Run ESLint before commits** - Catch issues early (`bun run lint`)
2. **Use --fix liberally** - Auto-fix simple issues quickly
3. **Don't disable rules without reason** - Fix root causes instead
4. **Combine with TypeScript** - Both are necessary for quality code
5. **Configure IDE integration** - Get real-time feedback while coding
6. **Include in CI/CD** - Prevent linting errors from reaching production
7. **Review ESLint output** - Learn from caught issues to avoid them
8. **Add copyright headers** - Run `bun run license` after creating new .ts/.tsx files
9. **Respect size limits** - Refactor large files/functions instead of disabling rules
10. **Use modular config** - Add rules to appropriate module in `eslint/` directory

## References

- ESLint documentation: https://eslint.org/docs/latest/
- typescript-eslint documentation: https://typescript-eslint.io/
- Flat config guide: https://eslint.org/docs/latest/use/configure/configuration-files
