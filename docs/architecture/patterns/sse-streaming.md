# SSE Streaming — Effect.Stream → Hono Bridge

> **Pattern**: Server-Sent Events (SSE) lifecycle management
> **Bridge utility**: `src/presentation/api/runtime/effect-sse.ts` (`runEffectSse`)

## TL;DR

**Every Sovrium SSE endpoint MUST go through `runEffectSse`.** The bridge owns
the lifecycle (preamble → drain → heartbeat → lifetime ceiling). Per-route code
owns only the source `Stream.Stream<A, E, R>`, the per-chunk encoder, and the
side-effect callbacks (`onHeartbeat`, `onTerminate`). Hand-rolling
`new ReadableStream({ start })` for an SSE response is a regression — three
endpoints used to do that and drifted on subtle details (heartbeat ordering,
abort observability, terminal-sentinel rendering).

## Three rules

### R1. All SSE responses go through `runEffectSse`

```ts
import { runEffectSse } from '@/presentation/api/runtime/effect-sse'
import { Stream } from 'effect'

return runEffectSse(c, source, encode, {
  preamble: [{ type: 'handshake' }],
  onTerminate: (reason) => releaseResources(reason),
})
```

The bridge sets up:

| Phase                 | What happens                                                      | Wire effect                                                                |
| --------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `preamble`            | Each item emitted as one `data: <json>\n\n` event                 | Handshake events arrive first                                              |
| `heartbeat` ticker    | Every `heartbeatMs` (default 15s) writes `{type:'heartbeat',...}` | `EventSource` clients + proxies stay alive                                 |
| `source` drain        | `Stream.runForEach` per-chunk write via the `encode` function     | Real-time forwarding of provider data                                      |
| `lifetime` ceiling    | After `lifetimeMs` (default 25s) the stream closes                | Browser `EventSource` reconnects; `fetch`/Playwright callers get clean EOF |
| `onTerminate(reason)` | Fires once with `'completed' \| 'timeout' \| 'aborted'`           | Caller-owned cleanup + persistence                                         |

`onTerminate` may return `void` or `Promise<void>`. When it returns a Promise,
the bridge `await`s it before the streamSSE callback resolves — required for
read-after-write contracts (e.g. chat-history persistence MUST be visible
before the HTTP response "ends" from the client's perspective).

### R2. Pre-flight errors map to non-200 via `Stream.peel`

`streamSSE` commits HTTP 200 the moment its callback awaits anything. Any
error mapping to a non-200 status (502/503/504) MUST happen BEFORE the source
reaches the bridge. The canonical pattern is `Stream.peel(Sink.head())`:

```ts
const scope = await Effect.runPromise(Scope.make())
const peelEffect = Effect.gen(function* () {
  const ai = yield* AiService
  const source = ai.chatStream({...})
  return yield* Stream.peel(source, Sink.head<ChatChunk>())
})

const result = await Effect.runPromise(
  peelEffect.pipe(
    Scope.extend(scope),                // keep scope alive across phases
    provideAiLive,
    Effect.timeoutFail({ duration, onTimeout: () => new StreamTimeout(...) }),
    Effect.either
  )
)

if (result._tag === 'Left') {
  await Effect.runPromise(Scope.close(scope, Exit.void))
  return mapErrorToStatus(c, result.left)  // 502/503/504
}

const [headOpt, rest] = result.right
const prepended = Stream.concat(Stream.succeed(headOpt.value), rest)
return runEffectSse(c, prepended, encode, {
  onTerminate: async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void))
  },
})
```

**Why manual `Scope.make()` + `Scope.extend`** instead of `Effect.scoped`:
`Stream.peel` returns a scope-bound rest stream. `Effect.scoped` would close
the scope (tearing down the in-flight provider HTTP connection) the moment
`Effect.runPromise` resolves — before the bridge's drain has a chance to read
a single chunk. Manual scope management keeps the scope alive across
pre-flight + drain; the bridge's `onTerminate` closes it for every termination
reason.

### R3. Mid-stream errors are observability events, not status codes

A failure during `Stream.runForEach` (the drain step) is a mid-stream error.
The HTTP 200 is already on the wire, so we CANNOT change status. The bridge:

1. Logs the error: `console.error('[sse] mid-stream error', err)`
2. Fires `onTerminate('aborted')`
3. Closes the heartbeat + lifetime timers

Callers relying on success-only side effects (e.g. persisting chat history,
publishing a final analytics event) **MUST guard on `reason === 'completed'`**.
The mid-stream `aborted` path indicates partial output reached the client and
no completion-tied work should run.

## Call-site checklist

When adding a new SSE endpoint:

- [ ] Import `runEffectSse` from `@/presentation/api/runtime/effect-sse`
- [ ] Build the source as an `Effect.Stream<A, E, R>` (use `Stream.async` for
      callback-based sources like channel listeners)
- [ ] Define an `encode: (chunk: A) => EncodedChunk` mapper (`{kind:'data',
payload}` for JSON events, `{kind:'terminal'}` for the literal `[DONE]`
      sentinel — chat-stream protocol only)
- [ ] Decide on `preamble` (handshake events emitted before the drain)
- [ ] If the source can fail BEFORE the first chunk, run a `Stream.peel`
      pre-flight to map those failures to non-200 status
- [ ] If completion-tied side effects exist, guard them with
      `reason === 'completed'` in `onTerminate`
- [ ] DO NOT construct `new ReadableStream({ start })` for the response body

## Reference call sites

> The `presence-handlers.ts` row said "W5b moves it to `api/realtime/`" until W5c, and
> that was wrong in both halves. It was W5c that moved the file, and the destination is
> `api/tables/`, not an `api/realtime/`: that directory cannot exist, because it would hold
> two files and neither `runtime/sse-stream.ts` (read by two slugs) nor `runtime/effect-sse.ts`
> (four) may be counted toward it. `tables` already owned the other half of the feature in
> `subscribe-handlers.ts`, which is the row directly below.

| Route                                               | Source                                 | Notes                                                  |
| --------------------------------------------------- | -------------------------------------- | ------------------------------------------------------ |
| `src/presentation/api/tables/presence-handlers.ts`  | `Stream.async` over channel listener   | Snapshot in preamble; `leavePresence` in `onTerminate` |
| `src/presentation/api/tables/subscribe-handlers.ts` | `Stream.async` over channel listener   | SSE branch only; WebSocket branch separate             |
| `src/presentation/api/agents/chat-stream.ts`        | `AiService.chatStream` + `Stream.peel` | Manual scope; persist-on-success-only                  |

## Reused constants

`src/presentation/api/runtime/sse-stream.ts` exports the canonical values:

```ts
SSE_HEARTBEAT_INTERVAL_MS = 15_000
SSE_STREAM_MAX_LIFETIME_MS = 25_000
SSE_RESPONSE_HEADERS = { 'Content-Type': 'text/event-stream', ... }
```

The bridge defaults `heartbeatMs` and `lifetimeMs` to these constants. Override
only when a specific endpoint has a documented reason (e.g. chat-stream
overrides `AI_CHAT_STREAM_TIMEOUT` for its pre-flight phase, NOT for the
bridge's lifetime ceiling).
