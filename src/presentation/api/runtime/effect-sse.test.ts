/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for `runEffectSse` — the Effect.Stream → Hono SSE bridge.
 *
 * Strategy: spin up a real Hono instance per test, mount a route that calls
 * `runEffectSse` with a controlled source + tiny `lifetimeMs`/`heartbeatMs`,
 * then drive it via `app.request('/')` and assert on the rendered SSE wire
 * format. No mocks — the bridge is small enough that the Hono `Context` is
 * authentic; the source is fed via `Stream.fromIterable` / `Stream.never`.
 *
 * Areas covered:
 *  - Preamble emits before drain
 *  - Data chunks render as `data: <json>` events
 *  - Terminal chunk renders the literal `data: [DONE]` sentinel
 *  - Heartbeat fires at the configured interval
 *  - Lifetime ceiling closes the stream and fires `onTerminate('timeout')`
 *  - Clean drain fires `onTerminate('completed')`
 *  - Mid-stream source error fires `onTerminate('aborted')` without crash
 *  - a layer-bound source is provided with `Stream.provide` before the bridge
 *  - The socket idle timeout armed per request outlasts the stream it carries
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { Context, Data, Effect, Layer, Stream } from 'effect'
import { Hono } from 'hono'
import {
  SSE_HEARTBEAT_INTERVAL_MS,
  SSE_STREAM_MAX_LIFETIME_MS,
} from '@/presentation/api/runtime/sse-stream'
import {
  runEffectSse,
  socketIdleTimeoutSecondsFor,
  type EncodedChunk,
  type RunEffectSseOptions,
  type SseTerminationReason,
} from './effect-sse'

/**
 * Tagged error for the mid-stream-failure test. Using an untagged `Error` in
 * `Stream.fail` collapses every untagged failure in the Effect failure channel
 * into the same `Error` shape, which `@effect/language-service` flags as a
 * type-safety smell (`effect(globalErrorInEffectFailure)`). A tagged error
 * keeps the failure discriminable for any `catchTag`/`catchTags` consumer.
 */
class ProviderError extends Data.TaggedError('ProviderError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

// SSE-event parser shared by all assertions — splits on `\n\n` event
// boundaries, filters `data:` lines, strips the field name. Returns the
// parsed payload (object for JSON, string for `[DONE]`).
const parseSseEvents = (body: string): ReadonlyArray<unknown> =>
  body
    .split('\n\n')
    .filter((line) => line.trim().startsWith('data:'))
    .map((line) => {
      const raw = line.replace(/^data:\s*/, '').trim()
      if (raw === '[DONE]') return '[DONE]'
      return JSON.parse(raw) as unknown
    })

// Build a one-route Hono app that bridges `source` via `runEffectSse`. Each
// test gets its own app so route handlers don't leak across cases.
const buildApp = <A, E>(
  source: Stream.Stream<A, E>,
  encode: (chunk: A) => EncodedChunk,
  options?: RunEffectSseOptions
): Hono => {
  const app = new Hono()
  app.get('/', (c) => runEffectSse(c, source, encode, options))
  return app
}

const dataEncoder = <A extends Record<string, unknown>>(chunk: A): EncodedChunk => ({
  kind: 'data',
  payload: chunk,
})

// Encoder used by the terminal-sentinel test — hoisted here so
// `unicorn/consistent-function-scoping` doesn't flag it as inner-scope-only.
type ChatLikeChunk = { type: 'content'; delta: string } | { type: 'done' }
const chatLikeEncoder = (chunk: ChatLikeChunk): EncodedChunk =>
  chunk.type === 'done' ? { kind: 'terminal' } : { kind: 'data', payload: { delta: chunk.delta } }

describe('runEffectSse', () => {
  // The bridge's mid-stream error path logs via the structured logger, which
  // writes the `[ISO] [ERROR] …` line to `process.stderr`. We silence it in the
  // success cases (which never trigger it) by spying-and-restoring — without
  // this, the error case's expected log would bleed into the test output.
  let stderrWriteSpy: ReturnType<typeof spyOn>

  beforeEach(() => {
    stderrWriteSpy = spyOn(process.stderr, 'write').mockImplementation(() => true)
  })

  afterEach(() => {
    stderrWriteSpy.mockRestore()
  })

  describe('drain ordering', () => {
    it('emits preamble before any source chunk', async () => {
      const source = Stream.fromIterable([{ delta: 'first' }, { delta: 'second' }])
      const app = buildApp(source, dataEncoder, {
        preamble: [
          { type: 'subscribed', table: 'orders' },
          { type: 'heartbeat', timestamp: 'preamble-ts' },
        ],
        lifetimeMs: 200,
        heartbeatMs: 10_000, // suppress heartbeat ticker during the test
      })

      const res = await app.request('/')
      const body = await res.text()
      const events = parseSseEvents(body)

      expect(events.length).toBeGreaterThanOrEqual(4)
      expect(events[0]).toMatchObject({ type: 'subscribed', table: 'orders' })
      expect(events[1]).toMatchObject({ type: 'heartbeat', timestamp: 'preamble-ts' })
      expect(events[2]).toMatchObject({ delta: 'first' })
      expect(events[3]).toMatchObject({ delta: 'second' })
    })

    it('renders data chunks as JSON-encoded `data:` events', async () => {
      const source = Stream.fromIterable([{ kind: 'insert', id: 1 }])
      const app = buildApp(source, dataEncoder, {
        lifetimeMs: 200,
        heartbeatMs: 10_000,
      })

      const res = await app.request('/')
      const body = await res.text()

      expect(body).toContain('data: {"kind":"insert","id":1}')
    })

    it('renders terminal chunks as the literal `[DONE]` sentinel', async () => {
      const source: Stream.Stream<ChatLikeChunk> = Stream.fromIterable([
        { type: 'content', delta: 'hello' },
        { type: 'done' },
      ])

      const app = buildApp(source, chatLikeEncoder, {
        lifetimeMs: 200,
        heartbeatMs: 10_000,
      })

      const res = await app.request('/')
      const body = await res.text()
      const events = parseSseEvents(body)

      expect(events.length).toBe(2)
      expect(events[0]).toMatchObject({ delta: 'hello' })
      expect(events[1]).toBe('[DONE]')
    })
  })

  describe('heartbeat ticker', () => {
    it('fires at the configured interval', async () => {
      // Source never completes — heartbeats are the only periodic output.
      // Lifetime closes the stream after ~150ms; at 30ms cadence, we expect
      // 3–4 heartbeats (more tolerant lower bound accommodates timer jitter
      // under load).
      const source = Stream.never
      const app = buildApp(source, dataEncoder, {
        lifetimeMs: 150,
        heartbeatMs: 30,
      })

      const res = await app.request('/')
      const body = await res.text()
      const events = parseSseEvents(body)

      const heartbeats = events.filter(
        (e): e is { type: 'heartbeat'; timestamp: string } =>
          typeof e === 'object' && e !== null && (e as { type?: unknown }).type === 'heartbeat'
      )
      expect(heartbeats.length).toBeGreaterThanOrEqual(2)
      expect(heartbeats.length).toBeLessThanOrEqual(6)
      // Each heartbeat carries an ISO-8601 timestamp.
      heartbeats.forEach((h) => {
        expect(h.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      })
    })

    it('fires onHeartbeat ride-along on each tick', async () => {
      const calls: ReadonlyArray<number> = []
      const onHeartbeat = (): void => void (calls as Array<number>).push(Date.now())

      const app = buildApp(Stream.never, dataEncoder, {
        lifetimeMs: 150,
        heartbeatMs: 30,
        onHeartbeat,
      })

      const res = await app.request('/')
      await res.text()

      expect(calls.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('lifetime ceiling', () => {
    it('fires onTerminate("timeout") when source never completes', async () => {
      const reasons: ReadonlyArray<SseTerminationReason> = []
      const onTerminate = (reason: SseTerminationReason): void =>
        void (reasons as Array<SseTerminationReason>).push(reason)

      const app = buildApp(Stream.never, dataEncoder, {
        lifetimeMs: 100,
        heartbeatMs: 10_000,
        onTerminate,
      })

      const res = await app.request('/')
      await res.text() // drains until lifetime closes

      expect(reasons).toEqual(['timeout'])
    })
  })

  describe('clean drain', () => {
    it('fires onTerminate("completed") when source drains successfully', async () => {
      const reasons: ReadonlyArray<SseTerminationReason> = []
      const onTerminate = (reason: SseTerminationReason): void =>
        void (reasons as Array<SseTerminationReason>).push(reason)

      const app = buildApp(Stream.fromIterable([{ a: 1 }, { a: 2 }]), dataEncoder, {
        lifetimeMs: 500,
        heartbeatMs: 10_000,
        onTerminate,
      })

      const res = await app.request('/')
      await res.text()

      // Drain finishes before the 500ms lifetime ceiling, so the first
      // termination reason wins.
      expect(reasons[0]).toBe('completed')
    })
  })

  describe('mid-stream errors', () => {
    it('fires onTerminate("aborted") without crashing when source fails', async () => {
      const reasons: ReadonlyArray<SseTerminationReason> = []
      const onTerminate = (reason: SseTerminationReason): void =>
        void (reasons as Array<SseTerminationReason>).push(reason)

      // Source emits one chunk, then fails — the 200 is on the wire by the
      // failure, so we can't map to a non-200. The bridge logs + aborts.
      const source = Stream.concat(
        Stream.fromIterable([{ delta: 'partial' }]),
        Stream.fail(new ProviderError({ message: 'provider exploded' }))
      )

      const app = buildApp(source, dataEncoder, {
        lifetimeMs: 500,
        heartbeatMs: 10_000,
        onTerminate,
      })

      const res = await app.request('/')
      const body = await res.text()

      expect(res.status).toBe(200) // already committed before failure
      expect(body).toContain('data: {"delta":"partial"}')
      expect(reasons[0]).toBe('aborted')
      // Error was logged for observability — the structured logger writes the
      // `[ISO] [ERROR] [sse] mid-stream error` line to stderr.
      expect(stderrWriteSpy).toHaveBeenCalledWith(expect.stringContaining('[sse] mid-stream error'))
    })
  })

  describe('layer-bound source', () => {
    it('drains a source whose requirements were provided first', async () => {
      // A toy service that produces a stream of one message. The stream
      // depends on `R = Greeter`; the caller discharges it with
      // `Stream.provide` before handing it to the bridge, which only accepts
      // a source with no requirements left.
      class Greeter extends Context.Service<Greeter, { readonly say: () => string }>()('Greeter') {}

      const GreeterLive = Layer.succeed(Greeter, Greeter.of({ say: () => 'hi-from-layer' }))

      const source: Stream.Stream<{ msg: string }, never, Greeter> = Stream.fromEffect(
        Effect.gen(function* () {
          const greeter = yield* Greeter
          return { msg: greeter.say() }
        })
      )

      const app = new Hono()
      app.get('/', (c) =>
        runEffectSse(c, source.pipe(Stream.provide(GreeterLive)), dataEncoder, {
          lifetimeMs: 200,
          heartbeatMs: 10_000,
        })
      )

      const res = await app.request('/')
      const body = await res.text()
      const events = parseSseEvents(body)

      expect(events).toContainEqual({ msg: 'hi-from-layer' })
    })
  })

  describe('socket idle timeout', () => {
    // Bun arms a 10 s idle timeout on every request, streaming ones included,
    // so a stream quieter than that is severed by the socket layer before its
    // own lifecycle runs. These pin the arithmetic that keeps the socket
    // alive strictly longer than the stream it carries.
    it('outlasts the shipped 25s lifetime ceiling', () => {
      expect(socketIdleTimeoutSecondsFor(SSE_STREAM_MAX_LIFETIME_MS)).toBeGreaterThan(
        SSE_STREAM_MAX_LIFETIME_MS / 1000
      )
    })

    it('outlasts the shipped 15s heartbeat, which Bun default would pre-empt', () => {
      // The heartbeat is 15 s and Bun's default 10 s: whatever we arm must
      // clear the heartbeat.
      expect(socketIdleTimeoutSecondsFor(SSE_STREAM_MAX_LIFETIME_MS)).toBeGreaterThan(
        SSE_HEARTBEAT_INTERVAL_MS / 1000
      )
    })

    it('rounds a sub-second lifetime up rather than down to zero', () => {
      // `0` is Bun's "never time out" sentinel — reaching it by rounding
      // would silently disable the reclaim path for short streams.
      expect(socketIdleTimeoutSecondsFor(200)).toBeGreaterThan(0)
    })

    it('stays within the 255s ceiling Bun accepts', () => {
      expect(socketIdleTimeoutSecondsFor(250_000)).toBeLessThanOrEqual(255)
    })

    it('opts out entirely when the stream outlives what Bun can express', () => {
      // Past 255 s there is no expressible timeout that beats the ceiling, so
      // the only correct answer is "no socket timeout" and let the stream's
      // own ceiling bound it.
      expect(socketIdleTimeoutSecondsFor(300_000)).toBe(0)
    })
  })
})
