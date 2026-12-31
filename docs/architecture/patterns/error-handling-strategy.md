# Error Handling Strategy

## Overview

Sovrium uses **Effect.ts typed errors** for predictable, composable error handling across all layers. This document describes the error type hierarchy, cross-layer propagation patterns, and user-facing error mapping.

## Core Principles

### 1. No Throw Statements

- Use `Effect.fail(error)` instead of `throw`
- Enforced via ESLint `no-throw-statements` rule
- Errors are values, not exceptions

### 2. Discriminated Union Errors

- All errors have a `readonly _tag` property
- Enables type-safe error matching with `Effect.catchTag`
- Pattern: `{ readonly _tag: 'ErrorName', readonly cause: unknown }`

### 3. Layer-Specific Errors

- **Domain**: Business rule violations
- **Application**: Use case failures, validation errors
- **Infrastructure**: Technical failures (DB, network, filesystem)
- **Presentation**: API response formatting

## Error Type Hierarchy

### Infrastructure Errors (Technical Failures)

Pure error classes a port or use-case names live in `src/domain/errors/`; an error only one infrastructure area raises is declared in that area (for example `src/infrastructure/server/lock-file-write-error.ts`):

```typescript
// Server creation failure
export class ServerCreationError {
  readonly _tag = 'ServerCreationError'
  constructor(readonly cause: unknown) {}
}

// CSS compilation failure
export class CSSCompilationError {
  readonly _tag = 'CSSCompilationError'
  constructor(readonly cause: unknown) {}
}

// Authentication failure
export class AuthError {
  readonly _tag = 'AuthError'
  constructor(readonly cause: unknown) {}
}
```

### Application Errors (Use Case Failures)

Located in `src/application/errors/`:

```typescript
// App schema validation failure
export class AppValidationError {
  readonly _tag = 'AppValidationError'
  constructor(readonly cause: unknown) {}
}

// Static generation failure
export class StaticGenerationError {
  readonly _tag = 'StaticGenerationError'
  constructor(readonly cause: unknown) {}
}
```

### Domain Errors (Business Rule Violations)

Located in `src/domain/errors/`:

Sovrium uses a **hybrid error pattern** with two approaches:

#### 1. Factory Pattern: `createTaggedError` (Simple Errors)

For simple errors that only need a `_tag` and `cause`:

```typescript
// src/domain/errors/create-tagged-error.ts
export function createTaggedError<T extends string>(tag: T) {
  return class {
    readonly _tag = tag
    constructor(readonly cause: unknown) {}
  } as new (cause: unknown) => { readonly _tag: T; readonly cause: unknown }
}

// Usage:
export const MyError = createTaggedError('MyError')
export type MyError = InstanceType<typeof MyError>
```

The value it builds is **not an `Error`**: it has no `message`, no stack and an empty class name.
Anything that prints or matches a message sees nothing; see
[Asserting a tagged refusal](#asserting-a-tagged-refusal).

#### 2. Class Pattern: `extends Error` (Complex Errors)

For errors that need custom properties (message, details, optional cause):

```typescript
// src/domain/errors/index.ts

// Authorization failures
export class ForbiddenError extends Error {
  readonly _tag = 'ForbiddenError'
  constructor(message: string) { super(message) }
}

// Database session context errors
export class SessionContextError extends Error {
  readonly _tag = 'SessionContextError'
  override readonly cause?: unknown
  constructor(message: string, cause?: unknown) { super(message); this.cause = cause }
}

// Unique constraint violations
export class UniqueConstraintViolationError extends Error {
  readonly _tag = 'UniqueConstraintViolationError'
  override readonly cause?: unknown
  constructor(message: string, cause?: unknown) { super(message); this.cause = cause }
}

// Input validation errors (with optional structured details)
export class ValidationError extends Error {
  readonly _tag = 'ValidationError'
  readonly details?: readonly { readonly record: number; readonly field: string; readonly error: string }[]
  constructor(message: string, details?: ...) { super(message); this.details = details }
}
```

#### When to Use Which Pattern

| Pattern                     | Use When                                                       | Examples                                                         |
| --------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------- |
| `createTaggedError` factory | Simple `_tag` + `cause` errors                                 | Infrastructure errors (ServerCreationError, CSSCompilationError) |
| `class extends Error`       | Custom properties, structured details, human-readable messages | Domain errors (ForbiddenError, ValidationError)                  |

Both patterns produce errors with a `readonly _tag` property compatible with `Effect.catchTag`.

**Current Error Locations by Layer**:

- **Domain**: `src/domain/errors/` (ForbiddenError, SessionContextError, UniqueConstraintViolationError, ValidationError, createTaggedError factory)
- **Application**: `src/application/errors/` (AppValidationError, StaticGenerationError)
- **Infrastructure**: declared in the area that raises them (AuthError in `src/infrastructure/auth/better-auth/`, LockFileWriteError in `src/infrastructure/server/`, etc.); the port-facing ones (ServerCreationError, CSSCompilationError, …) moved to `src/domain/errors/`
- **Presentation**: `src/domain/models/api/error.ts` (Effect Schema for API error responses)

### API Error Schemas (Response Formatting)

Located in `src/domain/models/api/error.ts` (abridged — read the file for
the full code list and the optional `error` / `details` / `field` members):

```typescript
import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

// Field-level validation error
export const fieldErrorSchema = Schema.Struct({
  field: Schema.String,
  message: Schema.String,
  code: optionalField(Schema.String),
}).annotate({ identifier: 'FieldError' })

// Validation error response
export const validationErrorResponseSchema = Schema.Struct({
  success: Schema.Literal(false),
  message: Schema.String,
  code: Schema.Literal('VALIDATION_ERROR'),
  errors: Schema.Array(fieldErrorSchema),
}).annotate({ identifier: 'ValidationErrorResponse' })

// Generic error response
export const errorResponseSchema = Schema.Struct({
  success: Schema.Literal(false),
  message: Schema.String,
  code: Schema.Literals([
    'UNAUTHORIZED',
    'FORBIDDEN',
    'NOT_FOUND',
    'BAD_REQUEST',
    'VALIDATION_ERROR',
    // ... see `ApiErrorCode` in the same file for the canonical list
  ]),
}).annotate({ identifier: 'ErrorResponse' })
```

The same file exports `ApiErrorCode`, a frozen lookup derived from the schema, so
call sites write `ApiErrorCode.FORBIDDEN` rather than the bare literal.

## Cross-Layer Error Propagation

### Pattern: Infrastructure → Application → Presentation

```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│  Infrastructure │ ──▶ │   Application   │ ──▶ │  Presentation   │
│                 │     │                 │     │                 │
│ DatabaseError   │     │ UserNotFound    │     │ 404 JSON        │
│ NetworkError    │     │ ValidationError │     │ Error Response  │
│ AuthError       │     │ WorkflowFailed  │     │                 │
└─────────────────┘     └─────────────────┘     └─────────────────┘
```

### Example: Database Error → User Not Found → 404 Response

```typescript
// Infrastructure Layer - Raw database error
class DatabaseError {
  readonly _tag = 'DatabaseError'
  constructor(readonly cause: unknown) {}
}

// Application Layer - Maps to domain error
const getUser = (id: number) =>
  Effect.gen(function* () {
    const repo = yield* UserRepository
    return yield* repo.findById(id).pipe(
      Effect.catchTag('DatabaseError', (e) =>
        // Map infrastructure error to domain error
        Effect.fail(new UserNotFoundError(id))
      )
    )
  })

// Presentation Layer - Maps to API response
const handler = async (c: Context) => {
  const result = await Effect.runPromise(getUser(parseInt(c.req.param('id'))).pipe(Effect.either))

  if (result._tag === 'Left') {
    const error = result.left
    // Map application error to HTTP response
    if (error._tag === 'UserNotFoundError') {
      return c.json({ error: 'User not found' }, 404)
    }
    return c.json({ error: 'Internal server error' }, 500)
  }

  return c.json({ user: result.right }, 200)
}
```

## Error Handling Patterns

### Pattern 1: Catching Specific Errors

```typescript
const program = Effect.gen(function* () {
  const user = yield* getUser(1)
  return user
}).pipe(
  // Catch specific error type
  Effect.catchTag('UserNotFoundError', (error) =>
    Effect.succeed({ user: null, error: 'User not found' })
  ),
  // Catch all remaining errors
  Effect.catchAll((error) => Effect.fail(new ApplicationError('Unexpected error', error)))
)
```

### Pattern 2: Error Recovery with Fallback

```typescript
const getUserWithFallback = (id: number) =>
  getUser(id).pipe(
    // Retry on transient errors
    Effect.retry({ times: 3 }),
    // Fallback to cached data
    Effect.catchTag('DatabaseError', () => getCachedUser(id)),
    // Final fallback
    Effect.orElse(() => Effect.succeed(defaultUser))
  )
```

### Pattern 3: Error Context Enrichment

```typescript
const enrichedProgram = program.pipe(
  Effect.mapError((error) => ({
    ...error,
    timestamp: new Date().toISOString(),
    requestId: generateRequestId(),
    userId: getCurrentUserId(),
  }))
)
```

### Pattern 4: Unified Error Handler

```typescript
// src/presentation/api/runtime/error-sanitizer.ts
export async function handleEffect<T, E>(
  c: Context,
  program: Effect.Effect<T, E>,
  options?: { successStatus?: number }
) {
  const result = await Effect.runPromise(program.pipe(Effect.either))

  if (result._tag === 'Left') {
    return mapErrorToResponse(c, result.left)
  }

  return c.json(result.right, options?.successStatus ?? 200)
}

function mapErrorToResponse(c: Context, error: unknown) {
  if (hasTag(error, 'UserNotFoundError')) return c.json({ error: 'User not found' }, 404)
  if (hasTag(error, 'UnauthorizedError')) return c.json({ error: 'Unauthorized' }, 401)
  if (hasTag(error, 'ForbiddenError')) return c.json({ error: 'Forbidden' }, 403)
  if (hasTag(error, 'ValidationError')) return c.json({ error: error.message }, 400)

  // Log unexpected errors
  console.error('Unexpected error:', error)
  return c.json({ error: 'Internal server error' }, 500)
}

function hasTag<T extends string>(error: unknown, tag: T): error is { _tag: T } {
  return typeof error === 'object' && error !== null && '_tag' in error && error._tag === tag
}
```

## User-Facing Error Messages

### Mapping Technical Errors to User Messages

| Technical Error                | HTTP Status | User Message                                       |
| ------------------------------ | ----------- | -------------------------------------------------- |
| `UserNotFoundError`            | 404         | "User not found"                                   |
| `InvalidEmailError`            | 400         | "Please enter a valid email address"               |
| `InsufficientPermissionsError` | 403         | "You don't have permission to perform this action" |
| `AuthError`                    | 401         | "Please sign in to continue"                       |
| `DatabaseError`                | 500         | "Something went wrong. Please try again."          |
| `RateLimitError`               | 429         | "Too many requests. Please wait a moment."         |

### A bound belongs to the request, not only to the response

A limit declared only on a response schema (`limit` at most 100, say) turns a caller's bad input into
a 500: the handler echoes the value, the answer fails its own validation, and the caller is told the
server broke. Validate the request against the same shared constant and answer 400 naming the allowed
range. For pagination that is `paginationRefusal` (`src/presentation/api/runtime/pagination-refusal.ts`)
over `MAX_PAGE_SIZE` (`src/domain/kernel/sql/page-window.ts`).

Run the check **after** the read gate: a 400 given before it confirms a resource that the 404 is there
to hide.

### Security Considerations

- **Never expose internal error details** to users
- Use generic messages for 500 errors ("Something went wrong")
- Log detailed errors server-side for debugging
- Return 404 for unauthorized cross-tenant access (prevents enumeration)

## Error Testing Strategy

### Unit Tests for Error Classes

```typescript
// src/domain/errors/server-creation-error.test.ts
import { describe, it, expect } from 'bun:test'
import { ServerCreationError } from './server-creation-error'

describe('ServerCreationError', () => {
  it('should have correct _tag', () => {
    const error = new ServerCreationError('connection failed')
    expect(error._tag).toBe('ServerCreationError')
  })

  it('should preserve cause', () => {
    const cause = new Error('original error')
    const error = new ServerCreationError(cause)
    expect(error.cause).toBe(cause)
  })
})
```

### Asserting a tagged refusal

Assert on the tag, never on a message:

```typescript
// ✅ works in Bun and in Playwright
await expect(run()).rejects.toMatchObject({ _tag: 'MyError' })

// ❌ Playwright reports "Received function did not throw" for a createTaggedError value,
//    as if the refusal were missing
await expect(run()).rejects.toThrow(/refused/)
```

When a helper must hand callers a real `Error`, wrap the value first, as `toBootFailure` does in
`specs/fixtures/inprocess-boot-failure.ts`.

### Integration Tests for Error Flows

```typescript
// E2E test for error handling
test('should return 404 for non-existent user', async ({ page }) => {
  const response = await page.request.get('/api/users/99999')
  expect(response.status()).toBe(404)
  const data = await response.json()
  expect(data.error).toBe('User not found')
})
```

## Enforcement

### ESLint Rules (Active)

| Rule                             | Purpose                                  |
| -------------------------------- | ---------------------------------------- |
| `no-throw-statements`            | Prevents `throw`, enforces `Effect.fail` |
| `functional/no-throw-statements` | FP enforcement                           |

### TypeScript Enforcement

- Errors must have `readonly _tag` property
- `Effect.catchTag` requires matching `_tag` types
- Effect error channel provides type safety

### Manual Review Checklist

- [ ] All errors extend the `{ _tag, cause }` pattern
- [ ] Infrastructure errors don't leak to API responses
- [ ] User-facing messages are generic and safe
- [ ] Unexpected errors are logged server-side
- [ ] Cross-tenant 404s prevent enumeration

## Related Documentation

- `@docs/architecture/patterns/react-effect-integration.md` - Effect in React
- `@docs/architecture/functional-programming.md` - FP principles
- `@docs/architecture/patterns/authorization-error-handling.md` - Auth-specific errors
- `@docs/infrastructure/framework/effect.md` - Effect.ts setup
