# Ports for route behaviour

**Status**: in force ([ADR-072](../decisions/072-thin-routes-and-ports-for-route-behaviour.md)):
a reach from a route into infrastructure fails lint.

**Scope**: every file under `src/presentation/api/`.

---

## Rationale

A route answers an HTTP request: it reads the request, calls a use-case, and shapes the answer.
When it also reaches `infrastructure/` for BEHAVIOUR (a cache to forget, a seal to open, a secret
to resolve, a realtime channel to join, a rate limit to charge), three things go wrong:

- the behaviour has no port, so a test of the route needs the real infrastructure, and a second
  implementation (a shared cache, a remote limiter) means editing every route that reached it;
- the use-case it should belong to does not know it happened, so a CLI verb or an MCP tool doing
  the same work forgets it;
- the boundaries allowance that admits it reads as a narrow permission while admitting anything.

## The rule

Infrastructure behaviour reaches a route only through a port: a `Context.Service` declared in
`src/application/ports/`, implemented by a `*-live.ts` in `src/infrastructure/<area>/`, provided
at the composition root (`src/infrastructure/layers/`), and yielded by a use-case. The route
names the use-case, never the area.

```ts
// ✅ the route calls a use-case; the use-case yields the port
// application/ports/services/image-variant-cache.ts
export class ImageVariantCache extends Context.Service<
  ImageVariantCache,
  { readonly forget: (fileId: FileId) => Effect.Effect<void> }
>()('sovrium/ImageVariantCache') {}

// application/use-cases/buckets/delete-file.ts
export const deleteFile = (
  id: FileId
): Effect.Effect<void, FileError, FileRepository | ImageVariantCache> =>
  Effect.gen(function* () {
    yield* (yield* FileRepository).delete(id)
    yield* (yield* ImageVariantCache).forget(id)
  })

// ❌ the route reaches the infrastructure module for behaviour
import { forgetDerivedVariants } from '@/infrastructure/storage/transform-cache'
```

**What may still cross by TYPE**: a route may name an infrastructure type (`import type {
createAuthInstance }`) for a value the composition root hands it as a parameter. A type import is
erased; it carries no behaviour. The boundaries config holds such an edge with
`dependency: { kind: 'type' }`, and `Type-Only Allowance Truth` fails when a comment claims "type
only" over an allowance that does not.

**Before adding a port**, look for one that already says it:

- **AI**: `AgentGuard` (`admitAction`, `reserveTokens`, `settleTokens`) holds an agent's limits
  and concurrency slots; `PersonAiRateLimiter` counts a person's AI spending (chat messages,
  transcriptions, chat attachments, knowledge search), one window each.
- **Realtime**: `RealtimeChannels` (channels, replayed changes, presence), `LiveConnections`
  (`register`: a connection's slot under its owner's cap) and `OnlinePeople` (`connect`);
  `RecordChangeFeed` is the model for a record subscription. A live connection, whose socket
  callbacks run outside any Effect fiber, reads these once at its handshake through
  `requestRealtime(c)` (`src/presentation/api/runtime/request-realtime.ts`), beside
  `requestEnv(c)`.
- **Storage**: `UploadSpools` and `UploadLedger` for a streamed or multipart upload;
  `ImageVariantCache` (read, keep, forget) for derived image variants; `ImageTransformService`
  (`readFormat` included) for an image transform.
- **Forms**: `SubmissionRateLimiter` for a per-form limit.

## Enforcement

| Rule                                                    | Held by                                                                                                   | Status                                                                                                                                                                                              |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A type edge stays a type edge                           | `dependency: { kind: 'type' }` in `eslint/boundaries.config.ts`, held true by `Type-Only Allowance Truth` | ENFORCING; `openapi/` → `infrastructure-auth` was the first such rule                                                                                                                               |
| `presentation-api` → `infrastructure-auth` by type only | a `kind: 'type'` allowance, and a `kind: 'value'` refusal whose message names this page                   | ENFORCING since stage C; the value sites that stood (5 static, 3 dynamic `import()`, in 7 files) were drained behind ports, and `eslint-suppressions.json` holds no `boundaries/dependencies` entry |
| Storage, realtime and AI reaches drained to zero        | a refusal for every route, by value and by type, whose message names this page; nothing re-allows         | ENFORCING; stage C froze the reaches per file (`ROUTE_INFRASTRUCTURE_REACHES`), the ports lanes drained every one, and the list and its rules were deleted (2026-12-06)                             |
| Repository access in a use-case, not a route            | `sovrium/no-repository-in-route` (zero baseline)                                                          | ENFORCING at zero baseline (the thin-routes lanes drained it, 2026-12-06); see [use-case-conventions.md](./use-case-conventions.md) § Thin routes                                                   |

## Common pitfalls

- **A port that is a function parameter.** Passing `forgetDerivedVariants` down through five calls
  is a port with no name: every caller must remember it. Declare the service.
- **Moving the import to `api/runtime/`.** A runtime helper that reaches infrastructure for
  behaviour is the same edge one directory over.
- **A dynamic import.** `await import('@/infrastructure/…')` is the same reach; `boundaries`
  reports it like a static import, and so does this rule.

## Related

- [ADR-072](../decisions/072-thin-routes-and-ports-for-route-behaviour.md)
- [use-case-conventions.md](./use-case-conventions.md) § Thin routes
- [effect-conventions.md](./effect-conventions.md) E1 (a use-case declares its `R`)
- [`docs/architecture/layout.md`](../layout.md) § Shapes to refuse
