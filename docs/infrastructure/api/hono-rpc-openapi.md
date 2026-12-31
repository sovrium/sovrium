# Hono RPC Client + OpenAPI Documentation

> **Dual-Track API Pattern**: Runtime routes optimized for RPC type safety + parallel OpenAPI schema for documentation

## Overview

Sovrium uses a **dual-track API architecture** that provides both type-safe RPC client access and comprehensive OpenAPI documentation from a single set of **Effect Schema** definitions.

### One validation library: Effect Schema

Sovrium has ONE validation library. Zod was removed on 2026-09-03 and is not installed.

| Library             | Usage                                                         | Locations                 |
| ------------------- | ------------------------------------------------------------- | ------------------------- |
| **Effect Schema**   | Everything — domain, application, infrastructure, wire models | all of `src/`             |
| `@hono/zod-openapi` | Document ASSEMBLER only (`OpenAPIHono`, `createRoute`)        | three files, listed below |

The name `@hono/zod-openapi` is now misleading and the package is kept for one
reason: it accepts a **raw JSON Schema** object in the positions Sovrium needs, so
it assembles the document without ever seeing a Zod schema. Its only importers are
`src/presentation/api/openapi/document.ts` and two files under
`src/presentation/api/openapi/`. The adapter that
turns an Effect Schema into that raw JSON Schema — plus the sentinels it uses and
the two dialect quirks worth knowing — is documented in
[`zod-hono-openapi.md`](zod-hono-openapi.md), which is authoritative for that half
and is current despite its filename.

**ESLint enforcement** (`eslint/infrastructure.config.ts`): `zod` and
`@hono/zod-validator` are banned across ALL of `src/`, with **no per-directory
exceptions** — the exceptions that used to exist for `src/domain/models/api/` and
`src/presentation/` were deleted with the migration. Because flat config resolves
exactly one `no-restricted-imports` block per file, each of the six layer blocks
restates the ban via a shared `REMOVED_VALIDATION_PACKAGES` const; a single
repo-wide entry is not available and would silently disarm the ban. The ban is a
live re-introduction guard, not a historical note: an unresolved specifier raises
no lint error on its own, so this rule is the only thing that catches a re-added
Zod.

**What this means when writing an endpoint**:

- **Use Effect Schema** for the wire contract, in `src/domain/models/api/`.
- **Use `effectValidator`** (`src/presentation/api/runtime/effect-validator.ts`) for
  runtime request validation — never `zValidator`.
- **Reach for `optionalField` / `withDefault`** rather than raw `Schema.optionalKey`
  or `withDecodingDefaultKey`; the raw combinators reject a present `undefined`,
  which is what a Hono allow-list query object actually produces. See
  [`../framework/effect.md`](../framework/effect.md).

### Architecture Diagram

```
┌──────────────────────────────────────────────────────────────────┐
│ SHARED EFFECT SCHEMAS (Domain Layer)                             │
│ src/domain/models/api/**/*.ts                                    │
│ - Schema.Struct wire contracts, optionalField / withDefault      │
└────────────────┬─────────────────────────────────────────────────┘
                 │
        ┌────────┴────────┐
        │                 │
        ▼                 ▼
┌──────────────────┐  ┌──────────────────────┐
│ RUNTIME ROUTES   │  │ OPENAPI DOCUMENT     │
│ (Presentation)   │  │ (Infrastructure)     │
├──────────────────┤  ├──────────────────────┤
│ Regular Hono     │  │ OpenAPIHono          │
│ + effectValidator│  │ + createRoute()      │
│ Path: :id        │  │ Path: {id}           │
│ Effect.gen       │  │ effect-openapi.ts    │
│                  │  │ → raw JSON Schema    │
└────────┬─────────┘  └─────────┬────────────┘
         │                      │
         ▼                      ▼
┌──────────────────┐  ┌──────────────────────┐
│ HONO RPC CLIENT  │  │ API DOCUMENTATION    │
│ (Frontend)       │  │ (Runtime)            │
├──────────────────┤  ├──────────────────────┤
│ hc<Narrowed>()   │  │ /api/openapi.json    │
│ Fully typed      │  │ /api/scalar          │
└──────────────────┘  └──────────────────────┘
```

## Why Dual-Track?

### The Problem

**OpenAPIHono** and **Hono RPC** are incompatible:

- OpenAPIHono uses OpenAPI path syntax: `/users/{id}`
- Hono RPC expects Hono path syntax: `/users/:id`
- You cannot export `AppType` from OpenAPIHono routes for RPC usage

### The Solution

**Separate concerns, share schemas**:

1. **Runtime routes** use regular Hono + `effectValidator` (RPC compatible)
2. **OpenAPI document** uses `OpenAPIHono` + `createRoute` (docs compatible)
3. **Both read** the same Effect Schema definitions from the domain layer

**Benefits**:

- ✅ Type-safe RPC client with autocomplete
- ✅ Beautiful API documentation (Scalar UI)
- ✅ Single source of truth (Effect Schema)
- ✅ No code duplication (schemas reused)
- ✅ Roadmap tracking (compare design vs implementation)

## File Structure

```text
src/
  domain/models/api/                    # Effect Schema wire contracts
    schema-defaults.ts                  # `withDefault` — a default the document publishes
    tables/, ai/, admin/…               # per-area contracts, one dir per slug

  presentation/api/                     # EVERYTHING that answers an HTTP request
    <slug>/routes.ts                    # runtime Hono routes (`:id` syntax)
    <slug>/openapi.ts                   # that slug's document fragment
    runtime/effect-validator.ts         # `effectValidator` — zValidator's twin
    openapi/                            # TIER: document assembly + its endpoints
      document.ts                       # OpenAPIHono document generator
      schema-to-json.ts                 # Effect Schema → raw JSON Schema
      expand-routes.ts                  # per-resource path expansion
      route-spec.ts
    client.ts                           # RPC client TYPES (narrowed); factories live in islands/runtime/rpc-client.ts
```

> **The OpenAPI generator moved to the presentation layer in W5a of the layout
> programme, and the reasoning it used to carry is retired.** It argued that
> document generation is tooling rather than request handling — but the document
> is SERVED, from `/api/openapi.json` and from the reference page, so it answers
> HTTP requests like everything else under `presentation/api/`. `openapi/` is one
> of the three api TIERS (beside `middleware/` and `runtime/`), and the one tier
> that legitimately registers routes of its own.
>
> There is no **scripts/export-openapi.ts** and no committed `schemas/` directory —
> the document is served at runtime (admin-guarded). Fetch it from a running app
> rather than looking for a checked-in copy.

## Creating API Endpoints

### Step 1: Define Effect Schemas (Domain Layer)

Wire contracts live in `src/domain/models/api/`. They are pure schema definitions:
`eslint/infrastructure.config.ts` Block B bans the Effect **runtime** (`Effect`,
`Context`, `Layer`, `pipe`, `flow`) there, so a file in this tree describes a shape
and never runs a program.

```typescript
// src/domain/models/api/user.ts
import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

export const userResponseSchema = Schema.Struct({
  id: Schema.String.pipe(Schema.check(Schema.isUUID())),
  name: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  email: Schema.String.annotate({ description: 'User email address' }),
  // A NULL column reaches the response encoder as `undefined`, so an optional
  // response field must accept it — `optionalField`, never `Schema.optionalKey`.
  nickname: optionalField(Schema.String),
})

export const createUserRequestSchema = Schema.Struct({
  name: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  email: Schema.String,
})

export type UserResponse = typeof userResponseSchema.Type
export type CreateUserRequest = typeof createUserRequestSchema.Type
```

Two spellings carry real traps, both documented in
[`../framework/effect.md`](../framework/effect.md):

- **`optionalField(S)`, not `Schema.optionalKey(S)`** — `optionalKey` is
  exact-optional and REJECTS a present key holding `undefined`.
- **`S.pipe(withDefault(x))`, not `withDecodingDefaultKey`** — same split, and
  `withDefault` additionally fixes the annotate-before-combinator order that
  decides whether `default` reaches the published document at all.

The one file allowed to name `Effect` in this tree is
`schema-defaults.ts`, because Effect 4 has no value-taking way to spell a
schema default (Block B2).

### Step 2: Create Runtime Route (Regular Hono)

Create route in `src/presentation/api/<slug>/` — one directory per feature slug:

```typescript
// src/presentation/api/users/routes.ts
import { Effect, Schema } from 'effect'
import { Hono } from 'hono'
import { effectValidator } from '@/presentation/api/runtime/effect-validator'
import {
  userResponseSchema,
  createUserRequestSchema,
  type UserResponse,
} from '@/domain/models/api/user'

export const createUsersRoute = () => {
  const route = new Hono()

  // GET /users/:id - Note: Hono syntax `:id`
  route.get('/:id', async (c) => {
    const id = c.req.param('id')

    const program = Effect.gen(function* () {
      // Your business logic here using Effect.gen
      // Example: yield* UserService.getById(id)

      const user: UserResponse = {
        id,
        name: 'John Doe',
        email: 'john@example.com',
        createdAt: new Date().toISOString(),
      }

      // Validate the response against the wire contract
      const validated = yield* Effect.try({
        try: () => Schema.decodeUnknownSync(userResponseSchema)(user),
        catch: (error) => new Error(`Validation failed: ${error}`),
      })

      return validated
    })

    try {
      const data = await Effect.runPromise(program)
      return c.json(data, 200)
    } catch (error) {
      return c.json({ error: 'Internal server error' }, 500)
    }
  })

  // POST /users
  route.post('/', effectValidator('json', createUserRequestSchema), async (c) => {
    const body = c.req.valid('json')

    const program = Effect.gen(function* () {
      // Your business logic here
      const user: UserResponse = {
        id: crypto.randomUUID(),
        ...body,
        createdAt: new Date().toISOString(),
      }

      return user
    })

    try {
      const data = await Effect.runPromise(program)
      return c.json(data, 201)
    } catch (error) {
      return c.json({ error: 'Internal server error' }, 500)
    }
  })

  return route
}
```

### Step 3: Chain the Route onto the Hono App

Routes are **chained**, not mounted with `app.route(...)`, and the wiring lives in
`src/presentation/api/compose-api-routes.ts`. Each area exports a
`chain<Area>Routes` function that takes the Hono app and returns it with the routes
added:

```typescript
// src/presentation/api/users/routes.ts
export function chainUsersRoutes<T extends Hono>(honoApp: T, config: UsersRouteConfig): T {
  return honoApp
    .get('/api/users/:id', (c) => handleGetUser(c, config))
    .post('/api/users', effectValidator('json', createUserRequestSchema), (c) =>
      handleCreateUser(c, config)
    )
}
```

```typescript
// src/presentation/api/compose-api-routes.ts — the composition root
const honoWithUsers = chainUsersRoutes(honoWithAnalytics, config)
```

**The chain's structure is load-bearing for RPC types.** `hc<T>()` infers the client
surface from the app's accumulated type, so a route area must stay ONE fluent
chain — splitting it breaks the generated `ClientRequest` types. That is why
`record-routes.ts` waives the `max-lines-per-function` cap in a comment rather
than being refactored into smaller functions, and why these functions are generic
in `T extends Hono` and return `T`.

### Step 4: Add OpenAPI Schema Definition

Update `src/presentation/api/openapi/document.ts`:

```typescript
import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import { userResponseSchema, createUserRequestSchema } from '@/domain/models/api/user'

const createOpenApiApp = () => {
  const app = new OpenAPIHono()

  // Define GET /api/users/{id} - Note: OpenAPI syntax `{id}`
  const getUserRoute = createRoute({
    method: 'get',
    path: '/api/users/{id}',
    summary: 'Get user by ID',
    tags: ['users'],
    request: {
      params: z.object({
        id: z.string().uuid(),
      }),
    },
    responses: {
      200: {
        content: {
          'application/json': {
            schema: userResponseSchema,
          },
        },
        description: 'User data',
      },
      404: {
        content: {
          'application/json': {
            schema: z.object({
              error: z.string(),
            }),
          },
        },
        description: 'User not found',
      },
    },
  })

  // Dummy handler (only for schema generation)
  app.openapi(getUserRoute, (c) => {
    return c.json({
      id: c.req.param('id'),
      name: 'John Doe',
      email: 'john@example.com',
      createdAt: new Date().toISOString(),
    })
  })

  // Define POST /api/users
  const createUserRoute = createRoute({
    method: 'post',
    path: '/api/users',
    summary: 'Create new user',
    tags: ['users'],
    request: {
      body: {
        content: {
          'application/json': {
            schema: createUserRequestSchema,
          },
        },
      },
    },
    responses: {
      201: {
        content: {
          'application/json': {
            schema: userResponseSchema,
          },
        },
        description: 'User created',
      },
    },
  })

  app.openapi(createUserRoute, (c) => {
    return c.json(
      {
        id: crypto.randomUUID(),
        name: 'John Doe',
        email: 'john@example.com',
        createdAt: new Date().toISOString(),
      },
      201
    )
  })

  return app
}

export const getOpenAPIDocument = () => {
  const app = createOpenApiApp()
  return app.getOpenAPIDocument({
    openapi: '3.1.0',
    info: {
      title: 'Sovrium API',
      version: '0.0.1',
    },
    servers: [{ url: 'http://localhost:3000' }],
    tags: [
      { name: 'infrastructure' },
      { name: 'users' }, // Add new tag
    ],
  })
}
```

## Using the RPC Client

### Frontend Setup

`@/presentation/islands/runtime/rpc-client` exports one factory per route area
(`createRecordsClient`, `createTableClient`, `createViewRecordsClient`), each typed
over a **narrowed** client type rather than the whole app. The types —
`RecordsClient`, `TableClient`, `ViewRecordsClient` — come from
`src/presentation/api/client.ts`, which exports types only:

```typescript
import { createRecordsClient, createTableClient } from '@/presentation/islands/runtime/rpc-client'

const records = createRecordsClient(window.location.origin)
const tables = createTableClient(window.location.origin)
```

> **Why narrowed, and not one `hc<ApiType>()`.** The full app type — every chained
> route plus middleware — exceeds TypeScript's instantiation depth limit, and
> `hc<ApiType>()` then silently returns `unknown` rather than failing loudly. The
> types file therefore builds each client type from a single area's
> `ReturnType<typeof chain…Routes>`. Add a new area by adding a type there and a
> factory in `rpc-client.ts`, not by widening an existing one. The factories'
> runtime is a small path-collecting proxy rather than `hono/client` itself, to
> keep that library out of every island's mount cost.

### Making Requests

```typescript
// Fully typed with autocomplete
const res = await records.api.tables[':tableId'].records.$get({
  param: { tableId: 'my-table' },
  query: { page: '1', limit: '25' },
})
const data = await res.json()
```

### React + TanStack Query

```typescript
import { useQuery, useMutation } from '@tanstack/react-query'
import { api } from './api'

function UserProfile({ userId }: { userId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ['users', userId],
    queryFn: async () => {
      const res = await api.api.users[':id'].$get({ param: { id: userId } })
      if (!res.ok) throw new Error('Failed to fetch user')
      return res.json()
    }
  })

  if (isLoading) return <div>Loading...</div>

  return <div>{data?.name}</div>
}

function CreateUser() {
  const mutation = useMutation({
    mutationFn: async (input: { name: string; email: string }) => {
      const res = await api.api.users.$post({ json: input })
      if (!res.ok) throw new Error('Failed to create user')
      return res.json()
    }
  })

  return (
    <button onClick={() => mutation.mutate({
      name: 'New User',
      email: 'new@example.com'
    })}>
      Create User
    </button>
  )
}
```

## API Documentation

### Scalar UI

Visit `http://localhost:3000/api/scalar` for beautiful interactive API documentation with:

- Endpoint explorer
- Request/response examples
- Schema definitions
- Try-it-out functionality

### OpenAPI JSON

Access raw OpenAPI schema at `http://localhost:3000/api/openapi.json` for:

- External tool integration
- Postman/Insomnia import
- Code generation (if needed)

### Exporting the Document

There is no export script — the OpenAPI document is served at runtime at `/api/openapi.json` (see above). Fetch it from a running app for version tracking, roadmap comparison, or external consumption.

## Effect.ts Integration

All API handlers follow Effect.gen patterns for:

### Dependency Injection

```typescript
// Define service interface
interface UserService {
  getById: (id: string) => Effect.Effect<User, UserNotFoundError>
}

// Use in handler
const program = Effect.gen(function* () {
  const userService = yield* UserService
  const user = yield* userService.getById(id)
  return user
})
```

### Error Handling

```typescript
// Define custom errors
class UserNotFoundError extends Data.TaggedError('UserNotFoundError')<{
  userId: string
}> {}

// Handle in route
const program = Effect.gen(function* () {
  const user = yield* userService.getById(id)
  return user
}).pipe(
  Effect.catchTag('UserNotFoundError', (error) =>
    Effect.succeed({ error: 'User not found', code: 'USER_NOT_FOUND' })
  )
)

try {
  const data = await Effect.runPromise(program)
  return c.json(data, 200)
} catch (error) {
  return c.json({ error: 'Internal server error' }, 500)
}
```

## Best Practices

### 1. Always Share Effect Schemas

❌ **Don't**: Define schemas separately for runtime and OpenAPI

```typescript
// a runtime route
const schema1 = Schema.Struct({ name: Schema.String })

// an openapi-routes spec
const schema2 = Schema.Struct({ name: Schema.String }) // Duplication!
```

✅ **Do**: Define once in the domain layer, import everywhere

```typescript
// src/domain/models/api/user.ts
export const userSchema = Schema.Struct({ name: Schema.String })

// Both the route and the OpenAPI spec import the same schema
import { userSchema } from '@/domain/models/api/user'
```

Sharing matters more here than under Zod, because the two tracks consume the
schema differently: the runtime track DECODES with it (via `effectValidator`),
while the OpenAPI track RENDERS it to JSON Schema (via `effect-openapi.ts`). A
duplicated definition drifts in one direction only, and the published document is
the half nobody runs a test against.

### 2. Use Effect.gen for All Handlers

Even simple handlers benefit from Effect patterns for consistency:

```typescript
route.get('/', async (c) => {
  const program = Effect.gen(function* () {
    // Business logic here
    return { message: 'Hello' }
  })

  try {
    const data = await Effect.runPromise(program)
    return c.json(data)
  } catch (error) {
    return c.json({ error: 'Internal server error' }, 500)
  }
})
```

### 3. Validate Responses

Always validate responses against the Effect Schema wire contract:

```typescript
const program = Effect.gen(function* () {
  const data = {/* ... */}

  // Ensure response matches schema
  const validated = yield* Effect.try({
    try: () => Schema.decodeUnknownSync(responseSchema)(data),
    catch: (error) => new Error(`Validation failed: ${error}`),
  })

  return validated
})
```

### 4. Keep Paths in Sync

**Runtime route** (Hono syntax):

```typescript
route.get('/users/:id', ...)
```

**OpenAPI schema** (OpenAPI syntax):

```typescript
createRoute({
  path: '/api/users/{id}',  // Note: /api prefix + {id}
  ...
})
```

## Troubleshooting

### Type errors with RPC client

**Problem**: Client shows type errors or "Property does not exist"

**Solution**: two causes, and they look identical at the call site.

1. The client is built over a type that is too wide. `hc<T>()` returns `unknown`
   when `T` exceeds TypeScript's instantiation depth — no error, just a client on
   which every property is missing. Build it from ONE area's
   `ReturnType<typeof chain…Routes>`, as `src/presentation/api/client.ts` does for its types.
2. The route area was split across several functions. The fluent chain's structure
   is what the RPC types are inferred from, so breaking it up erases them.

### OpenAPI schema missing endpoints

**Problem**: New endpoints don't appear in `/api/openapi.json`

**Solution**: Remember to add parallel OpenAPI route definition in `openapi-schema.ts`

### Path parameter mismatch

**Problem**: RPC client can't find route with path parameters

**Solution**:

- Runtime route: Use Hono syntax `/users/:id`
- OpenAPI schema: Use OpenAPI syntax `/api/users/{id}`

### ESLint error: "Zod is BANNED in src/"

**Problem**: something imported `zod` or `@hono/zod-validator`.

**Error message** (the current one — it has no EXCEPTION clause, because there are
no exceptions left):

```
Zod is BANNED in src/ — the whole tree is on Effect Schema. The package is no
longer installed; this rule is what keeps it from coming back one import at a
time. `@hono/zod-openapi` remains, as the OpenAPI document GENERATOR only, and is
confined to `src/presentation/api/openapi/` and
`openapi-schema.ts`.
```

**Solution**: there is no directory to move the file to. Convert the schema to
Effect Schema — including in `src/domain/models/api/`, which used to be the
sanctioned exception and is not one any more. Note the package is not installed
either, so the import would not resolve regardless.

```typescript
// ❌ Zod, anywhere in src/
import { z } from 'zod' // ESLint error, and an unresolvable specifier

export const UserSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
})

// ✅ Effect Schema
import { Schema } from 'effect'

export const UserSchema = Schema.Struct({
  // Effect 4: `Schema.UUID` is gone. Its v3 semantics — the loose hex-dashed
  // shape — are `isGUID()`. `isUUID()` is NOT the counterpart: it additionally
  // demands an RFC version nibble of 1-8 and rejects ids v3 accepted.
  id: Schema.String.check(Schema.isGUID()),
  name: Schema.NonEmptyString,
})
```

Three translations are not one-to-one, and each typechecks while meaning
something narrower than the Zod it replaces. They are tabulated in
[`../framework/effect.md`](../framework/effect.md); in short:

| Zod                     | Effect 4                               | Do NOT reach for                                     |
| ----------------------- | -------------------------------------- | ---------------------------------------------------- |
| `z.string().optional()` | `optionalField(Schema.String)`         | `Schema.optionalKey` — rejects a present `undefined` |
| `z.string().default(x)` | `Schema.String.pipe(withDefault(x))`   | `withDecodingDefaultKey` — same rejection            |
| `z.string().uuid()`     | `Schema.String.check(Schema.isGUID())` | `isUUID()` — strictly narrower                       |

## Related Documentation

- `@docs/infrastructure/framework/hono.md` - Hono web framework basics
- `@docs/infrastructure/framework/effect.md` - Effect.ts patterns
- `@docs/architecture/layer-based-architecture.md` - Layer separation
- `@docs/architecture/api-conventions.md` - API naming conventions
