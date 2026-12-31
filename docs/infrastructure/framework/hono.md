# Hono - Ultrafast Web Framework

## Overview

**Package**: `hono`
**Version**: 5.0.3 (Bun adapter: `@hono/bun` 1.0.2)
**Purpose**: Ultrafast, lightweight web framework for building APIs and web applications on Bun
**Full Reference**: https://hono.dev/llms.txt
**Upstream source**: `vendor/hono/`, brought by `bun run vendor:fetch --only hono` (see below)

## Vendored Upstream Source

`bun run vendor:fetch --only hono` brings the **whole** `honojs/hono` repository, at the `v<version>` tag of the
version installed, into `vendor/hono/`: a gitignored, read-only copy ([ADR-031](../../architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)). `hono` is an
**exact pin**, so a bump is always deliberate, and it records the new tag in the same commit
(`Vendored Snapshot Drift` fails otherwise).

| Read this                            | For                                                                    |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `@vendor/hono/src/...`               | the router implementations, `Context`, `HTTPException`, the middleware |
| `@vendor/hono/src/middleware/...`    | what a built-in middleware actually does before adopting it            |
| `@vendor/hono/adapters/bun/src/...`  | the Bun adapter (`@hono/bun`), including `upgradeWebSocket`            |
| `@vendor/hono/runtime-tests/bun/...` | executable Bun-specific behaviour, which the website does not document |
| `@vendor/hono/docs/MIGRATION.md`     | every breaking change between majors                                   |

> **`@hono/bun` is versioned apart from `hono`.** Since v5 the adapters live in
> the same repository (`adapters/<runtime>/`) but publish on their own
> versions, so the copy holds the adapter's source as of the `hono` tag:
> `adapters/bun/package.json` reads `1.0.1` at `v5.0.3`, while Sovrium installs
> `1.0.2`. `Vendored Snapshot Drift` gates only `hono` itself; read the adapter
> source there as one patch behind until a `hono` tag carries it.

- **This document is authoritative** for Sovrium's usage rules: thin handlers
  over `Effect.gen` programs, `setupAuthRoutes` and the middleware ordering,
  the dynamically compiled CSS route, request validation through
  `effectValidator` over Effect Schema.
- **The upstream source is for implementation detail only** — reading the real
  router or middleware when a behaviour is unclear.
- **Never import from it** (`sovrium/no-vendor-import` fails the lint gate) and
  never edit it: the next fetch replaces it.

## Hono 5 in Sovrium (2026-12-20, from 4.13.27)

What the major changed for this codebase, and the convention each item left behind:

| Hono 5 change                                             | Sovrium's convention                                                                                                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hono/bun` is gone                                        | Import `getBunServer`, `upgradeWebSocket`, `websocket`, `getConnInfo`, `toSSG` from `@hono/bun` (exact pin)                                                         |
| `c.req.routePath` / `c.req.matchedRoutes` removed         | `routePath(c)` / `matchedRoutes(c)` from `hono/route`. They read the real match result: a test drives a real `Hono` app (`app.request`), never a hand-built context |
| `c.req.query()` / `queries()` values typed `\| undefined` | Read a whole query through `readRequestQuery` / `readRequestQueries` (`src/presentation/api/runtime/request-query.ts`); never an `as Record<string, string>`        |
| `c.req.json()` returns `unknown`                          | Decode through `effectValidator`, `decodeJsonBody` or the kernel parsers; never `c.req.json<T>()` as a cast                                                         |
| `toSSG` hook options removed                              | Pass hooks as `plugins: [{ beforeRequestHook }, defaultPlugin()]`: `defaultPlugin()` is applied only when `plugins` is omitted                                      |
| Non-`Error` throws reach `onError`, wrapped (`err.cause`) | `app-error-boundary.ts` unwraps Hono's wrapper (`thrownValueOf`) before classifying, logging and reporting; the client still gets the fixed 500 sentence            |
| `c.json(undefined)` throws                                | `runEffect` sends an explicit empty JSON body for an `Effect<void>`                                                                                                 |
| Env type parameter is invariant through `on`/`get`        | Guard chains are typed as the plain `Hono` they are built on; handlers read the session through `ContextWithSession`                                                |
| Wildcards, signed cookies, `app.mount`, JSX signals       | No use in `src/` (signed cookies here are Better Auth's own)                                                                                                        |

The OpenAPI generator (`@hono/zod-openapi` 1.6.4, peer `hono >=4.10.0`) and the Scalar page
(`@scalar/hono-api-reference`, peer `^4.12.5 || ^5`) were probed on Hono 5 before the bump.

## Why Hono for Sovrium

- **Ultra-Lightweight**: Under 14kB, no dependencies
- **Blazing Fast**: Optimized routing engine
- **Web Standard APIs**: Built on standard Request/Response
- **Bun-Ready**: Runs natively on Bun without adapters
- **TypeScript First**: Excellent type inference for routes, params, and context
- **Effect Compatible**: Works seamlessly with Effect.ts for business logic
- **Server-Side Rendering**: Renders React components server-side

## Sovrium-Specific Patterns

### Entry Point

```typescript
// src/index.ts
import { Hono } from 'hono'

const app = new Hono()

// Routes are mounted via setupAuthRoutes, setupStaticRoutes, etc.
export default app
```

### Integration with Effect

Hono routes consume Effect programs from the Application layer:

```typescript
app.get('/users/:id', async (c) => {
  const id = Number(c.req.param('id'))

  const program = Effect.gen(function* () {
    const user = yield* fetchUser(id)
    const posts = yield* fetchUserPosts(user.id)
    return { user, posts }
  }).pipe(Effect.provide(AppLayer))

  // Effect 4: `Effect.either` is `Effect.result`, and it yields a `Result`, not
  // an `Either` — the tags are `Success`/`Failure` and the payloads
  // `.success`/`.failure`. See @docs/infrastructure/framework/effect.md.
  const result = await Effect.runPromise(program.pipe(Effect.result))

  if (result._tag === 'Failure') {
    return c.json({ error: 'Failed to fetch user' }, 500)
  }

  return c.json(result.success)
})
```

### Server-Side Rendering with React

```typescript
import { renderToString } from 'react-dom/server'

app.get('/', (c) => {
  const html = renderToString(<HomePage />)
  return c.html(html)
})
```

### Auth Routes Setup

Better Auth is mounted at `/api/auth/*` via `setupAuthRoutes()`:

```typescript
// src/presentation/api/auth/better-auth-routes.ts
export function setupAuthRoutes(honoApp, app?) {
  if (!app?.auth) return honoApp // No auth = 404 for /api/auth/*

  const authInstance = createAuthInstance(app.auth)

  // CORS, auth check, rate limiting middleware applied first
  return app.on(['POST', 'GET'], '/api/auth/*', async (c) => {
    return authInstance.handler(c.req.raw)
  })
}
```

### Middleware Stack

Sovrium applies middleware in this order:

1. **CORS** — for `/api/auth/*` routes
2. **Auth check** — for `/api/auth/admin/*` (returns 401 before parameter validation)
3. **Rate limiting** — for admin and auth endpoints
4. **Better Auth handler** — processes the request

### Static Assets

CSS is served dynamically via Hono route (compiled from domain theme models):

```typescript
app.get('/assets/output.css', async (c) => {
  const compiled = yield * compileCSS(app)
  return c.text(compiled.css, 200, {
    'Content-Type': 'text/css',
    'Cache-Control': 'public, max-age=31536000',
  })
})
```

### Route patterns and order

**A `:param{regex}` must span the whole path segment.** `/assets/output-:hash{[a-f0-9]{8}}.css`
registers without an error, never matches a real address and answers 404. Put the literals inside the
expression and take the value out in the handler:

```typescript
// ❌ a parameter in the middle of a segment is matched as literal text
app.get('/assets/output-:hash{[a-f0-9]{8}}.css', handler)

// ✅ the parameter is the segment
app.get('/assets/:file{output-[a-f0-9]{8}\\.css}', (c) => {
  const hash = c.req.param('file').slice('output-'.length, -'.css'.length)
  // ...
})
```

Prove a new pattern with `app.request('/assets/output-0a1b2c3d.css')`: only a request shows the miss.

**An engine address is registered before `setupPageRoutes`.** The page routes end with the language
route, `/:lang/*`, which matches any first segment and is terminal: it answers 404 itself instead of
calling `next()`. A route mounted after it, such as `/s/:token`, is never reached and nothing is
logged. `compose-hono-app.ts` holds the order.

### API Validation with Effect Schema

Request validation uses `effectValidator`
(`src/presentation/api/runtime/effect-validator.ts`) — a thin wrapper over
`hono/validator` that decodes the target with `Schema.decodeUnknownResult`.
Schemas come from `src/domain/models/api/`:

```typescript
import { listRecordsQuerySchema } from '@/domain/models/api/tables/params'
import { createRecordRequestSchema } from '@/domain/models/api/tables/records'
import { effectValidator } from '@/presentation/api/runtime/effect-validator'

honoApp
  .get('/api/tables/:tableId/records', effectValidator('query', listRecordsQuerySchema), (c) =>
    handleListRecords(c, resolveApp())
  )
  .post('/api/tables/:tableId/records', effectValidator('json', createRecordRequestSchema), (c) =>
    handleCreateRecord(c, resolveApp())
  )
```

`c.req.valid('query')` / `c.req.valid('json')` inside the handler is typed from
the schema. On a decode failure the middleware answers **400** with the
project's canonical error envelope — `{ success, message, code, errors[] }`,
one `errors[]` entry per failing field — the same envelope
`validateRequest` produces, so every 4xx on the API speaks one shape.

**An undeclared key is dropped, even on a `strictKeys` schema.** Of the decoders, only `decodeSafe`
and `decodeOrThrow` (`@/domain/kernel/config-parsing/decode`) read that annotation; `effectValidator`
decodes with Effect's defaults and ignores it. A request that must be refused for an unknown key is
decoded in the handler with `decodeSafe`.

The validator accepts a `Schema.Codec<A, I, never, never>`: those two `never`s
say decoding is synchronous and dependency-free, so a schema needing a service
or an async step is rejected at the type level rather than at runtime.

### Error Handling

```typescript
// Global error handler
app.onError((err, c) => {
  console.error('Server error:', err)
  return c.json({ error: 'Internal Server Error' }, 500)
})

// 404 handler
app.notFound((c) => {
  return c.json({ error: 'Not Found' }, 404)
})
```

### Testing Hono Routes

```typescript
import { test, expect } from 'bun:test'
import app from './index'

test('GET / returns hello message', async () => {
  const req = new Request('http://localhost/')
  const res = await app.fetch(req)
  expect(res.status).toBe(200)
})
```

## Key Differences from Generic Hono

- **Effect for business logic**: Hono handlers are thin wrappers, Effect.gen for workflows
- **Dynamic CSS**: CSS compiled per-theme at runtime, not static files
- **Auth via Better Auth**: Not custom middleware — Better Auth handles all `/api/auth/*`
- **Effect Schema end to end**: `effectValidator` over `hono/validator` for request validation — no schema-library middleware, and no Zod anywhere in `src/`
- **SSR with React**: Server-side rendered React components via `renderToString`

## Full Documentation

- Official: https://hono.dev/
- LLM-optimized: https://hono.dev/llms.txt
- GitHub: https://github.com/honojs/hono
