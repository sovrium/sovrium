# Layer-Based Architecture in Sovrium

> **Note**: This is part 10 of the split documentation. See navigation links below.

## Layer Communication Patterns

### Pattern 1: Presentation → Application → Domain

```typescript
// Presentation Layer (React Component)
function UserProfile({ userId }) {
  const program = GetUserProfile({ userId }) // Application Layer use case
  // ...
}
// Application Layer (Use Case)
export const GetUserProfile = (input) =>
  Effect.gen(function* () {
    const user = yield* userRepo.findById(input.userId) // Infrastructure
    const isValid = validateUser(user) // Domain Layer (pure)
    return user
  })
// Domain Layer (Pure Function)
export function validateUser(user: User): boolean {
  return user.isActive && validateEmail(user.email).isValid
}
```

### Pattern 2: Application → Infrastructure (via Interface)

```typescript
// Application Layer defines interface
export class UserRepository extends Context.Service<
  UserRepository,
  {
    readonly findById: (id: number) => Effect.Effect<User, UserNotFoundError>
  }
>()('UserRepository') {}
// Infrastructure Layer implements interface
export const UserRepositoryLive = Layer.succeed(UserRepository, {
  findById: (id) => Effect.promise(() => database.query('SELECT ...')),
})
// Application Layer uses interface (dependency injection)
const program = Effect.gen(function* () {
  const repo = yield* UserRepository
  const user = yield* repo.findById(123)
  return user
})
```

### Pattern 3: Error Handling Across Layers

```typescript
// Domain Layer: Business rule violation
export class InvalidEmailError extends Data.TaggedError('InvalidEmailError')<{
  readonly message: string
}> {}
// Application Layer: Use case error
export class UserNotFoundError extends Data.TaggedError('UserNotFoundError')<{
  readonly userId: number
}> {}
// Infrastructure Layer: Technical error
export class DatabaseError extends Data.TaggedError('DatabaseError')<{
  readonly message: string
  readonly cause?: unknown
}> {}
// Application Layer handles all error types
const program = Effect.gen(function* () {
  const email = 'user@example.com'
  // Domain validation
  const validation = validateEmail(email)
  if (!validation.isValid) {
    return yield* Effect.fail(new InvalidEmailError({ message: validation.error }))
  }
  // Infrastructure access
  const user = yield* userRepo.findByEmail(email) // May fail with UserNotFoundError or DatabaseError
  return user
})
// Presentation Layer maps errors to user-friendly messages
const result = await Effect.runPromise(program.pipe(Effect.result))
if (result._tag === 'Failure') {
  const error = result.failure
  if (error._tag === 'InvalidEmailError') {
    return c.json({ error: error.message }, 400)
  }
  if (error._tag === 'UserNotFoundError') {
    return c.json({ error: 'User not found' }, 404)
  }
  if (error._tag === 'DatabaseError') {
    return c.json({ error: 'Internal server error' }, 500)
  }
}
```

---

### Pattern 4: A page read, planned (data-loading programme)

The read path of [ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md), as it
lands. Each node names its layer (D domain, A application, P presentation, I
infrastructure) and its home; a home without the `src/` prefix is planned. Detail:
[page-data-plan.md](../patterns/page-data-plan.md).

```mermaid
flowchart TD
  R["Request: page or partial<br/>P api/pages/page-render-pipeline.ts, api/runtime/content-partial.ts"]
  ST["Session + identity stamp, one statement<br/>A ports/services/identity-stamp.ts -> I infrastructure/auth/"]
  FP["Permission fingerprint, single evaluator<br/>A use-cases/tables/permissions/"]
  PL["Compiled plan, at boot<br/>D models/app/pages/data-plan/"]
  H["Head phase: visibility, auth, page-level record -> 404 / 503<br/>A use-cases/pages/"]
  S["Section reads, bounded width, spans<br/>A use-cases/pages/"]
  C{"Read-set cache hit?<br/>A ports/services/read-set-cache.ts -> I server/cache/"}
  DB["Reads as the caller: records, aggregates, read models<br/>A use-cases/tables/, I database/ (read set: the config closure)"]
  ST2["Stream: shell first, sections as template elements<br/>P render/page/"]
  PAY["Page data payload keyed by query key<br/>P render/page/page-data-payload.tsx"]
  SEED["Seed the shared query client, no mount fetch<br/>P islands/runtime/seed-page-data.ts"]
  IS["Islands: interaction reads only, via POST /api/reads<br/>P islands/, runtime/planned-query.ts"]
  T["Server-Timing from spans<br/>I telemetry/server-timing-tracer.ts, server/middleware/server-timing-header.ts"]
  R --> ST --> FP --> H
  PL --> H --> S --> C
  C -- hit --> ST2
  C -- miss --> DB --> C
  ST2 --> PAY --> SEED --> IS
  S -.spans.-> T
```

### Pattern 5: A write, and everything it refreshes

The write path of [ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md),
as it lands. Detail: [write-refresh-contract.md](../patterns/write-refresh-contract.md).

```mermaid
flowchart TD
  IN["User input: edit, create, delete, form, action<br/>P islands/"]
  OPT["Optimistic paint and snapshot, row lists by id<br/>P islands/runtime/apply-write.ts, write-snapshot.ts"]
  W["Write route with mutation id<br/>P api/middleware/mutation-id.ts"]
  UC["Write use-case or automation run, mutation id in the write context<br/>A use-cases/tables, automations"]
  TX["Commit through the announcing write primitive<br/>I database/"]
  G["Write generation bump<br/>I server/cache/write-generations.ts"]
  HD["X-Sovrium-Wrote: tables, row-filtered ids, generations<br/>P api/runtime/write-receipt-headers.ts"]
  EV["Change event, judged per subscriber; mutation id only to the writer<br/>I realtime/"]
  AW["applyWrite<br/>P islands/runtime/apply-write.ts"]
  RL["Row lists: patch by id; create: re-read"]
  DR["Counts, charts, badges: one batched POST /api/reads"]
  RG["Server-drawn regions: regions-mode partial, deferred until blur"]
  VC["Visited pages whose read set intersects: dropped"]
  FAIL["Refused write: restore snapshot, inline errors, no ghost row"]
  IN --> OPT --> W --> UC --> TX --> G --> HD --> AW
  TX --> EV --> AW
  W -- error --> FAIL
  AW --> RL & DR & RG & VC
```

**Rules both flows obey.** Application reaches infrastructure only through ports. The compiler
(domain) and the runner (application) run every functional-programming rule; islands and the HTTP
surface are imperative zones. Effect rules E1 to E6: the runner returns an `Effect` and never runs
or provides a layer; every read that can reject is a `tryPromise` with a typed catch; the cache,
the write generations and the identity stamp are each a `Layer.effect` acquiring with
`acquireRelease`; a swallowed cache failure falls back to a live read and is logged before the
swallow; every binding has a timeout. Parallel reads state their width. In the browser, only the
click interceptor and the seed reader are eager; `applyWrite`, the navigation controller, the
visited-page cache and `planned-query` are lazy chunks, and no inline script is added.

## Navigation

[← Part 9](./09-layer-4-infrastructure-layer-external-services.md) | [Part 11 →](./11-integration-with-functional-programming.md)

**Parts**: [Part 1](./01-start.md) | [Part 2](./02-overview.md) | [Part 3](./03-what-is-layer-based-architecture.md) | [Part 4](./04-why-layer-based-architecture-for-sovrium.md) | [Part 5](./05-sovriums-four-layers.md) | [Part 6](./06-layer-1-presentation-layer-uiapi.md) | [Part 7](./07-layer-2-application-layer-use-casesorchestration.md) | [Part 8](./08-layer-3-domain-layer-business-logic.md) | [Part 9](./09-layer-4-infrastructure-layer-external-services.md) | **Part 10** | [Part 11](./11-integration-with-functional-programming.md) | [Part 12](./12-testing-layer-based-architecture.md) | [Part 13](./13-file-structure.md) | [Part 14](./14-best-practices.md) | [Part 15](./15-common-pitfalls.md) | [Part 16](./16-resources-and-references.md) | [Part 17](./17-summary.md)
