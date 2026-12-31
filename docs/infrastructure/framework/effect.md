# Effect.ts - Typed Functional Programming Library

## Overview

**Package**: `effect`
**Version**: `4.2.1` (exact pin — see [ADR-026](../../architecture/decisions/026-effect-4-migration.md))
**Purpose**: Comprehensive typed functional programming library for TypeScript with explicit error handling, dependency injection, and structured concurrency
**Full Reference**: https://effect.website/llms.txt

## Vendored Upstream Source

`bun run vendor:fetch --only effect` brings the whole `Effect-TS/effect` monorepo, at the `effect@<version>` tag of the
version installed, into `vendor/effect/`: a gitignored, read-only copy ([ADR-031](../../architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)). Core is
`vendor/effect/packages/effect/src/`, Effect Schema included, and the `@effect/ai-*` providers are
under `vendor/effect/packages/ai/`.

> **Effect 4.0.0 moved `effect/unstable/*`.** The OTLP exporters, the HTTP client and
> devtools live at `effect/observability/*`, `effect/http/*` and `effect/devtools`,
> still marked unstable; `tsconfig.tsgo.json` allows them only in the three files
> ADR-026 accepts. And GA changed the JSON Schema emitter three ways (anonymous `$defs`
> extraction, `isPattern` export, `additionalProperties`) — Sovrium's producer
> neutralises all three; see ADR-026 Amendment 1 before touching
> `src/domain/models/app/app-json-schema.ts`.

- **This document is authoritative** for Sovrium's usage rules (layer separation,
  `Effect.gen` vs `async/await`, validation boundaries).
- **The upstream source is for implementation detail only** — reading the real
  combinator/Schema internals when a behavior is unclear. Never import from it.
- An `effect` bump records the new tag in the same commit
  (see `@docs/infrastructure/dependency-bump-checklist.md`).

## Why Effect for Sovrium

- **Type-Safe Error Handling**: Errors tracked at the type level, impossible to ignore
- **Dependency Injection**: Built-in, type-safe DI via Context and Layer
- **Composability**: Build complex workflows from simple building blocks
- **Testability**: Pure functional core makes testing trivial without mocks
- **Excellent TypeScript Integration**: Full type inference

## Sovrium-Specific Patterns

### Effect.gen vs async/await: Layer Separation

| Aspect           | Effect.gen                  | async/await                     |
| ---------------- | --------------------------- | ------------------------------- |
| **Use Case**     | Business logic, use cases   | HTTP routes, component effects  |
| **Layer**        | Application, Infrastructure | Presentation                    |
| **Error Types**  | Tracked in type system      | Thrown exceptions (untracked)   |
| **Dependencies** | Injected via Effect Context | Manual DI or globals            |
| **Testability**  | Pure, easy to mock          | Requires mocking infrastructure |

**Rule**: Write business logic with `Effect.gen`, consume it with `async/await` in Hono routes and React components.

### Application Layer: Effect.gen

```typescript
// src/application/use-cases/RegisterUser.ts
export const RegisterUser = (
  input: RegisterUserInput
): Effect.Effect<
  User,
  InvalidEmailError | UserAlreadyExistsError,
  UserRepository | EmailService | Logger
> =>
  Effect.gen(function* () {
    const logger = yield* Logger
    const userRepo = yield* UserRepository

    const existingUser = yield* userRepo.findByEmail(input.email).pipe(Effect.option)
    if (existingUser._tag === 'Some') {
      return yield* Effect.fail(new UserAlreadyExistsError({ email: input.email }))
    }

    const newUser = createUser(input)
    yield* userRepo.save(newUser)
    yield* logger.info(`New user registered: ${newUser.email}`)
    return newUser
  })
```

### Presentation Layer: async/await

```typescript
// src/presentation/api/routes/users.ts
app.post('/register', async (c) => {
  const body = await c.req.json()
  const program = RegisterUser(body).pipe(Effect.provide(AppLayer))
  // v4: `Effect.either` -> `Effect.result`, and the result is a `Result`, not an
  // `Either` — tags are `Success`/`Failure`, payloads `.success`/`.failure`.
  const result = await Effect.runPromise(program.pipe(Effect.result))

  if (result._tag === 'Failure') {
    const error = result.failure
    if (error._tag === 'InvalidEmailError') return c.json({ error: error.message }, 400)
    if (error._tag === 'UserAlreadyExistsError')
      return c.json({ error: 'User already exists' }, 409)
    return c.json({ error: 'Internal server error' }, 500)
  }

  return c.json(result.success, 201)
})
```

### Service Definition Pattern

```typescript
import { Effect, Context, Layer } from 'effect'

// Define service interface. v4 replaces `Context.Tag('X')<X, Shape>()` with the
// two-stage `Context.Service<X, Shape>()('X')` — the type params move IN FRONT
// of the id string.
class UserRepository extends Context.Service<
  UserRepository,
  {
    readonly findById: (id: number) => Effect.Effect<User, UserNotFoundError>
    readonly save: (user: User) => Effect.Effect<void, DatabaseError>
  }
>()('UserRepository') {}

// Implement with Layer
const UserRepositoryLive = Layer.effect(
  UserRepository,
  Effect.gen(function* () {
    const db = yield* Database
    return UserRepository.of({
      findById: (id) => Effect.tryPromise({/* ... */}),
      save: (user) => Effect.tryPromise({/* ... */}),
    })
  })
)
```

### Error Types with Data.TaggedError

```typescript
import { Data } from 'effect'

class UserNotFoundError extends Data.TaggedError('UserNotFoundError')<{
  readonly userId: number
}> {}

class DatabaseError extends Data.TaggedError('DatabaseError')<{
  readonly cause: unknown
}> {}

// Pattern match on errors
const program = fetchUser(1).pipe(
  Effect.catchTag('UserNotFoundError', () => Effect.succeed(defaultUser)),
  Effect.catchTag('DatabaseError', (error) => Effect.fail(new ServiceUnavailableError()))
)
```

### Running Effects

```typescript
// Run as Promise (most common in Presentation layer)
Effect.runPromise(program)

// Run synchronously (must not have async operations)
const result = Effect.runSync(Effect.succeed(42))

// Run with Result for error handling (v4: `Either` became `Result`)
const result = await Effect.runPromise(program.pipe(Effect.result))
if (result._tag === 'Failure') {
  /* handle result.failure */
}
```

### `Effect.catch`, not `Effect.catchAll`

`catchAll` is `catch` in v4, with an identical signature. It is exported as
`catch_ as catch`, so `Effect.catch(...)` is legal while a NAMED import would be
a reserved word. `catchAllCause` is `catchCause`. `catchTag` / `catchTags` are
unchanged.

### Yieldable narrowing — `Ref`, `Deferred` and `Fiber` are no longer Effects

v3 let you `yield* someRef` inside `Effect.gen`. v4 narrowed the `Yieldable`
surface: reach for the explicit combinator (`Ref.get`, `Deferred.await`,
`Fiber.join`) instead. This is a behaviour change the type-checker catches.

## Absorbed packages — `effect/{devtools,http,observability}`

v4 absorbed three former dependencies into core, so this migration **deleted**
them rather than replacing them:

| Was                                          | Is now                                                |
| -------------------------------------------- | ----------------------------------------------------- |
| `@effect/experimental` -> `DevTools`         | `effect/devtools` (`DevTools.layer(url?)`, unchanged) |
| `@effect/platform` -> `FetchHttpClient`      | `effect/http/FetchHttpClient`                         |
| `@effect/opentelemetry` -> `Otlp*` exporters | `effect/observability/Otlp*`                          |

Up to rc.118 all three lived under `effect/unstable/*`; 4.0.0 GA (#8354) moved them to
these top-level paths and kept them marked unstable.

`effect/Metric` is a **stable** top-level module; only the OTLP exporter wiring
is marked unstable.

**What unstable costs**: these paths may break in a MINOR release, not only a
major. Sovrium accepts that for exactly two files —
`src/infrastructure/telemetry/observability-runtime.ts` and
`src/infrastructure/devtools/devtools-layer.ts` — neither of which touches the
config surface. `@effect/tsgo` reports every other use as `unstableApiUsage`;
`tsconfig.tsgo.json` allows the three module paths for those files (and the
runtime's test) only.

```typescript
// src/infrastructure/devtools/devtools-layer.ts
import { DevTools } from 'effect/devtools'

export const DevToolsLayer = DevTools.layer()
export const isDevToolsEnabled = (): boolean => process.env['EFFECT_DEVTOOLS'] === '1'
```

### `@effect/language-service` — REMOVED

The TypeScript language-service plugin is gone, along with the `tsconfig.json`
`plugins` entry, the `prepare` hook that patched the local TypeScript install on
every `bun install`, the `--include-effect` quality flag, and the stdout-scanning
the plugin forced on the TypeScript gate. See
[ADR-026](../../architecture/decisions/026-effect-4-migration.md).

## Schema in v4 — the renames that bite

The ones a reader of this page will hit first. The left column carries two axes, because
Sovrium reached v4 from two directions: an Effect 3 upgrade in
`src/domain/models/app/`, and the Zod removal in `src/domain/models/api/`,
where the analogue to reach for is not the one the name suggests:

| v3 / Zod                                                | v4                                    | Note                                                                                                                                                                             |
| ------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Schema.Schema<A, I>`                                   | `Schema.Codec<A, I>`                  | v4's `Schema<T>` takes ONE type param. `Schema.Schema.Type` is unchanged; `Schema.Schema.Encoded` -> `Schema.Codec.Encoded`                                                      |
| `Schema.annotations({...})`                             | `Schema.annotate({...})`              | Also: a trailing `annotate` after a `check` lands on the CHECK, not the node                                                                                                     |
| `Schema.Union(A, B)`                                    | `Schema.Union([A, B])`                | variadic -> array                                                                                                                                                                |
| `Schema.Literal(a, b)`                                  | `Schema.Literals([a, b])`             | v4 `Literal` takes exactly ONE literal                                                                                                                                           |
| `Schema.Record({key, value})`                           | `Schema.Record(key, value)`           | object -> positional; order is load-bearing                                                                                                                                      |
| `Schema.minLength(n)` etc.                              | `Schema.check(Schema.isMinLength(n))` | `check` is DATA-LAST, so the surrounding `.pipe(...)` survives                                                                                                                   |
| `positive` / `negative` / `nonNegative` / `nonPositive` | REMOVED                               | use `isGreaterThan(0)` etc.                                                                                                                                                      |
| `Schema.filter(predicate)`                              | `Schema.check(Schema.makeFilter(p))`  | a type-guard REFINEMENT goes to `Schema.refine` instead — the distinction is decidable from the AST's `TypePredicateNode`, and getting it wrong silently WIDENS a published type |
| `Schema.optionalWith(S, {default: () => X})`            | `S.pipe(withDefault(X))`              | the raw combinator takes an **Effect**, not a thunk — and the `Key` variant is the wrong half; see the two rows below and "Schema defaults need an `Effect`"                     |
| `z.string().optional()`                                 | `optionalField(Schema.String)`        | **`Schema.optionalKey` is NOT the analogue** — it is exact-optional and REJECTS a present key holding `undefined`; `Schema.optional` (= `optionalKey(UndefinedOr(S))`) is        |
| `z.string().default(x)`                                 | `Schema.String.pipe(withDefault(x))`  | **`withDecodingDefaultKey` is NOT it** — same split; `withDecodingDefault` substitutes for an absent key AND a present `undefined`                                               |
| `Schema.decodeUnknownEither`                            | `Schema.decodeUnknownResult`          | the migration table says `decodeUnknownExit`, which changes the RETURN TYPE                                                                                                      |
| `ParseResult.ParseError`                                | `Schema.SchemaError`                  | `ParseResult.ParseIssue` -> `SchemaIssue.Issue`                                                                                                                                  |
| `JSONSchema.make(S)`                                    | `Schema.toJsonSchemaDocument(S)`      | returns a `{dialect, schema, definitions}` WRAPPER in draft-2020-12, not a bare JSON Schema                                                                                      |
| **`Schema.decodeUnknownSync`**                          | **unchanged**                         | ~2,850 call sites needed no edit — do not "fix" them                                                                                                                             |
| **`Schema.optional`**                                   | **unchanged**                         | still renders `{ readonly x?: T \| undefined }`                                                                                                                                  |

Two that are NOT renames and will type-check while meaning the opposite:

- **`Schema.DateFromSelf` -> `Schema.Date`** is correct — but it leaves v3's own
  `Schema.Date` (ISO string -> Date) spelled identically and meaning the reverse.
  The v3 behaviour is `Schema.DateFromString` in v4.
- **`Schema.UUID` -> `Schema.isUUID()`** is a semantic NARROWING, not a rename.
  v3's `UUID` is the loose hex-dashed shape, which is v4's **`isGUID()`**;
  `isUUID()` additionally demands an RFC version nibble of 1-8.

### `.optional()` and `.default()` each split in two, and the narrow half rejects a present `undefined`

Zod's `.optional()` accepts THREE inputs — key absent, key present holding
`undefined`, key present holding a value. Effect 4 splits that across two
combinators, and `.default()` splits the same way. Both times the name that
reads like the analogue is the wrong half:

| spelling                     | absent | present `undefined` | present value |
| ---------------------------- | ------ | ------------------- | ------------- |
| `z.string().optional()`      | OK     | OK                  | OK            |
| `Schema.optionalKey(String)` | OK     | **REJECTED**        | OK            |
| `Schema.optional(String)`    | OK     | OK                  | OK            |
| `z.string().default('x')`    | `'x'`  | `'x'`               | OK            |
| `withDecodingDefaultKey(…)`  | `'x'`  | **REJECTED**        | OK            |
| `withDecodingDefault(…)`     | `'x'`  | `'x'`               | OK            |

`optionalKey` is EXACT-optional — `{ readonly x?: string }`, no `| undefined` —
so a present key holding `undefined` fails with `Expected string at ["x"]`.
Upstream defines `optional<S>` as `optionalKey<UndefinedOr<S>>`, which restores
all three cases while still rejecting a wrong-typed value, and still rejecting
`null`. `withDecodingDefault` wraps its ENCODED side in the same `optional`.

**This is not a theoretical narrowing here**, for two structural reasons.
Requests: query and body inputs are assembled as explicit allow-list objects
with EVERY key present, because Hono silently drops an undeclared query param
(rationale above `parseConversationsQuery` in
`src/presentation/api/admin/agents-routes.ts`), so an unsupplied param arrives
as a present `undefined` and was answered with **400**. Responses: a `NULL`
column reaches the response encoder as `undefined`, so the ENCODE side fails
the same way — `GET /api/tables/{id}` returned **500** on
`tableSchema.description`. Measured during the move from Zod to Effect Schema,
`specs/admin` went from **163 failures to 0** once both halves were widened.

Neither is spelled raw at a call site. Two helpers own the pairing, and every
wire-format schema funnels through them:

- **`optionalField`** — `src/domain/kernel/config-parsing/optional-field.ts`.
- **`withDefault`** — `src/domain/models/api/schema-defaults.ts`, which
  is additionally the only file in `src/domain/models/api/` allowed to name
  `Effect` (`eslint/infrastructure.config.ts` Block B2).

Do not quote a call-site count here — count it
(`rg -c 'optionalField\(' src/domain/models/api`). The figures in the migration
notes were already stale within a day of being written, for the ordinary reason
that a growing API surface adds fields.

They exist because the widening costs something in the published document, and
the helper is what pays it back. `toJsonSchemaDocument` renders an `Undefined`
union member as **`{ "type": "null" }`**, structurally indistinguishable from a
real `Schema.NullOr`, so a bare `Schema.optional(Schema.String)` emits
`anyOf: [{type: 'string'}, {type: 'null'}]` and tells every generated client the
field accepts `null`, which it does not. Each helper therefore marks its own
output with the `sovrium:optional-undefined` `title` sentinel, and
`stripOptionalUndefined` in `effect-openapi.ts` drops the branch and the marker
together before the document ships.

**Two emission facts decide where that marker can go** — both measured on
`4.0.0-rc.108` and re-measured unchanged on `4.0.0`, and both siblings of the `annotate`-after-`check` rule in the
table above:

- an annotation on the **`Schema.Undefined` union member itself is DROPPED**, so
  the marker cannot go where it logically belongs. An annotated `Schema.Undefined`
  inside a `Union` emits a bare `{ "type": "null" }`, while the same annotation
  on the `String` member survives as `{ "type": "string", "title": … }`.
- an annotation on the **`decodeTo` node `withDecodingDefault` returns never
  reaches JSON Schema at all** — not the `title`, not the `default`. So
  `withDefault` annotates the INNER node, before the combinator, and the marker
  surfaces inside `anyOf[0]` rather than on the wrapper.
  `stripOptionalUndefined` reads both positions.

### Schema defaults need an `Effect`, and the pipe order is load-bearing

All four v4 spellings — `withDecodingDefaultKey`, `withDecodingDefault`,
`withDecodingDefaultTypeKey`, `withDecodingDefaultType` — declare
`defaultValue: Effect.Effect<…>`. There is no value-taking variant: a plain
value and a thunk both fail at runtime with `Sync adapter can only throw schema
errors`. So a schema cannot express a default without naming `Effect`, which
collides head-on with the domain-layer purity bans in
`eslint/infrastructure.config.ts`. Two sanctioned exceptions exist, both narrow
and both recorded in that file:

- **Block A2** — the five `src/domain/models/app/**` files that carry a default
  import `Effect` directly, listed by explicit path.
- **Block B2** — `src/domain/models/api/**` goes through ONE bridge module,
  `src/domain/models/api/schema-defaults.ts`, which exports
  `withDefault(value)`. It is the only file in that tree allowed to name
  `Effect`; every wire-format schema writes `Schema.String.pipe(withDefault('x'))`
  and keeps the full ban. `Context`, `Layer`, `pipe` and `flow` stay banned in
  both. `eslint/infrastructure.config.test.ts` pins the exception by resolving
  the real `eslint.config.ts` for those paths.

**The combinator alone does not publish the default.** Measured on
`4.0.0-rc.108` (re-measured unchanged on `4.0.0`) against `Schema.toJsonSchemaDocument`, all three spellings below
decode identically — only the emitted document tells them apart:

| Pipe order                               | JSON Schema `default` |
| ---------------------------------------- | --------------------- |
| `withDecodingDefaultKey` alone           | ABSENT                |
| `withDecodingDefaultKey` then `annotate` | ABSENT (dropped)      |
| `annotate` then `withDecodingDefaultKey` | present               |

This is the same cause as the `annotate`-before-`check` rule: the combinator
wraps the node, so a trailing annotation no longer lands on it. Zod's
`.default(x)` emits `"default": x` in the OpenAPI document, so the two wrong
orders silently drop a key from the published API contract while every decode
test stays green. `withDefault` bakes in the correct order for exactly that
reason — do not reproduce the raw combinator at a call site.

Two residual caveats belong to the schema NODE, not to the helper:
`Schema.Number` renders as an `anyOf` (number | `"Infinity"` | `"-Infinity"` |
`"NaN"`) and carries no annotations at all, so it publishes no default in any
spelling; and a refined node (`Schema.Finite`, `Schema.Int`, anything with a
`check`) nests it as `allOf: [{ default: x }]` rather than putting it on the
node. Both are pinned in `schema-defaults.test.ts`.

## Runtime and lifecycle — the server-owned `ManagedRuntime`

> **The runtime is CURRENT, and so is scope ownership — W3a and W4 both landed.** W3a landed
> the ownership rule below: `createDomainRuntime`
> (`src/infrastructure/server/domain-runtime.ts`) is built in `createServer`, resolved ONCE
> before the listener binds, published to every request as a resolved context, and disposed
> after the socket drain in `createStopEffect`. Handlers reach it through `provideDomain`,
> re-exported by `src/infrastructure/logging/request-effect.ts`.
>
> **W4 then converted the three resources that runtime made scopable**: the cron scheduler
> (`scheduling/cron-scheduler-live.ts`) and the two pg `LISTEN` clients
> (`database/ai-compute-listener.ts`, `ai-knowledge-listener.ts`) release on scope exit rather
> than through a hand-written disposer, and `createStopEffect` is the socket drain plus
> `runtime.dispose()`. Standing rule E3
> (`@docs/architecture/patterns/effect-conventions.md`) is met, and `Effect Runtime Drift`
> floors the count at 3 with `enforceScoped: true`.
>
> **The shape is `Layer.effect`, never `Layer.scoped`.** This is a v3→v4 removal that the
> Schema table above does not cover, confirmed by
> `rg 'declare const scoped' node_modules/effect/dist/Layer.d.ts` returning nothing.
> `Layer.scoped` is gone because `Layer.effect` absorbed it: it delegates to
> `Layer.effectContext`, which is `fromBuildMemo((_, scope) => Scope.provide(effect, scope))`,
> and returns `Layer<I, E, Exclude<R, Scope>>`. So a construction body may
> `yield* Effect.acquireRelease` and `yield* Effect.scope` without leaking a `Scope`
> requirement into `createAppLayer`'s type
> (`vendor/effect/packages/effect/src/Layer.ts:1014` → `:1029` → `:1075`).

### The rule

**The domain `ManagedRuntime` is owned by the `ServerInstance`**: created in `createServer`,
handed to route setup as a parameter, disposed in `createStopEffect`. **Never a module-level
singleton.**

```ts
// createServer
const runtime = ManagedRuntime.make(createAppLayer(app.auth)) // lazy
const honoApp = await buildHonoApp(app, configHash, { auth, runtime }) // a PARAMETER

// createStopEffect, after the socket drain (which stays)
const createStopEffect = () =>
  Effect.gen(function* () {
    // …existing drain: cron dispose, server.stop(), server.stop(true)…
    yield* Effect.promise(() => runtime.dispose())
  })
```

### Why ownership-by-instance, and why never a singleton

`serverMode: 'inprocess'` boots the server **inside the Playwright worker, many times per
process** — `specs/fixtures/server-inprocess.ts:245` calls `resetDbCache()` on every boot for
exactly this class of contamination. A module-level runtime frozen on the first app's auth
config would then serve every later spec, and the failure would read as a flaky test rather
than as a shared-state bug.

Three more things follow from the instance owning it:

- **Scoped layers become viable at all** (E3). A scope is only useful if something holds it for
  longer than a boot program, and the server's lifetime is that something. This is why the cron
  scheduler's root `runFork` and the two pg listeners' mutable classes could not be converted
  before W3: a finalizer built on a boot scope fires the moment registration returns. W4
  converted all three once this was in place.
- **`--watch` stays correct.** `auth` is in `RESTART_KEYS` (`classify-config-change.ts`), so no
  hot swap can invalidate a runtime built from `createAppLayer(app.auth)`. A config change that
  would matter forces a full restart by construction rather than by care.
- **better-auth stays lazy.** `Layer.unwrap` plus the dynamic import already defer it, and a
  `ManagedRuntime` is lazy until its first run — **provided** `app-layer.test.ts`'s
  child-process probe is extended to build _through_ the runtime. Without that extension the
  invariant stops being tested rather than stops being true, which is the worse of the two.

Transport is the same vector the better-auth work used: **routes receive the runtime as a
parameter**, and the type is surfaced through the existing pure re-export facade
(`src/infrastructure/logging/request-effect.ts`) rather than by opening
`infrastructure-app-layer` to the presentation layer. One boundaries edge did have to be
added, and only one: `domain-runtime.ts` itself imports `createAppLayer`, so
`eslint/boundaries.config.ts` allows that single file — by `path`, not by element type — to
reach `infrastructure-app-layer`, the same standing that `src/index.ts` has as the other
composition root. `eslint/boundaries.config.test.ts` pins it in both directions.

### What this replaces

| Was                                                                                                     | Is, or becomes                                                                  | Shipped?        |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------- |
| 20 `effect-runner.ts` files rebuilding layers per request                                               | the runtime provides them once; each runner retires with its last caller        | in progress     |
| An S3 `LIST` per signed-URL request (`StorageLive` re-provided by `routes/buckets/effect-runner.ts:21`) | one cached, non-fatal, logged probe                                             | in progress     |
| An uncached 2 s Ollama probe per AI request (`ai-service-live.ts:476`)                                  | `getCachedOllamaReachable` (`ollama-reachability.ts:90`)                        | in progress     |
| `disposeCronScheduler`, called by hand from `createStopEffect`                                          | scope exit                                                                      | **yes** (W4)    |
| 0 scoped resources in `src/`                                                                            | ≥ 3 `Effect.acquireRelease` (cron + the two pg listeners), floored by the drift | **yes** (W4)    |
| A per-resource disposer list in `createStopEffect`                                                      | the socket drain plus one `runtime.dispose()`                                   | **yes** (W3/W4) |

**Two layers must change shape first**, or a route-level outage becomes a boot failure:
`storage-service-live.ts:191-212` (env validation stays fatal; the `s3ValidateBucket()` LIST
becomes a once-cached, non-fatal, logged probe) and `ai-service-live.ts:476-483`.

### How many runtimes there are, and what watches

`scripts/drift/check-effect-runtime-drift.ts` holds the count against the committed allowlist
`scripts/baselines/effect-runtime-sites.json` — today **two**, both in the telemetry bootstrap
(`observability-runtime.ts`), and three once the domain runtime lands. The comparison is an
**equality in both directions**: an unlisted `ManagedRuntime.make` fails, and so does an
allowlisted one that no longer exists.

The OTel tracer living in a _separate_ `ManagedRuntime` is not an oversight. It must be
available during the boot window, before the domain layer exists. It stays separate.

## Key Differences from Typical Usage

- **Domain Layer**: Pure functions only (no Effect, no side effects)
- **Application Layer**: Effect.gen for workflows, use cases
- **Infrastructure Layer**: Effect services implementing ports (`Context.Service` + Layer)
- **Presentation Layer**: async/await consuming Effect programs via `Effect.runPromise`
- **Validation**: Effect Schema, everywhere — domain, application, infrastructure, and
  the `src/domain/models/api/` wire contracts. The OpenAPI document is rendered FROM
  those same schemas by the JSON Schema adapter in
  `src/presentation/api/openapi/schema-to-json.ts`, and
  runtime route validation goes through `effectValidator`
  (`src/presentation/api/runtime/effect-validator.ts`). Zod is uninstalled and banned in
  `src/` by `eslint/infrastructure.config.ts` — see
  [`../api/zod-hono-openapi.md`](../api/zod-hono-openapi.md).

## Full Documentation

- Official: https://effect.website/docs/introduction
- LLM-optimized: https://effect.website/llms.txt
- GitHub: https://github.com/Effect-TS/effect
