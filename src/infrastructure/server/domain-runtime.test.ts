/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Duration, Effect, Layer, ManagedRuntime, Option } from 'effect'
import { Hono } from 'hono'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import {
  METERED_REFINEMENT_BUDGET,
  REFINEMENT_MAX_CONCURRENT,
} from '@/domain/models/process-env/ai/ai-refinement-caps'
import { Logger } from '@/infrastructure/logging/logger'
import { createDomainRuntime } from './domain-runtime'
import { domainContextMiddleware, provideDomain, requireDomainContext } from './request-services'
import { hasSelfRequestHandler, installSelfRequestHandler } from './self-request-handler'
import { ServerState, type ServerStateShape } from './server-state'

/**
 * The invariants the server-owned runtime rests on, in the order they matter:
 *
 *  1. `ManagedRuntime` builds its layer ONCE and caches the result. Everything
 *     else here is downstream of that, and it is an upstream behaviour rather
 *     than ours, so it gets a direct measurement instead of an assumption.
 *  2. A runtime is per-server. Two `createDomainRuntime` calls share nothing —
 *     the invariant `serverMode: 'inprocess'` depends on, since one process
 *     boots many servers.
 *  3. A request discharges its requirements from the PUBLISHED CONTEXT, so no
 *     number of requests builds a layer.
 *
 * `mock.module` is deliberately unused: it contaminates Bun's process-global
 * module cache for every later test file (see `@docs/infrastructure/testing/bun-test.md`).
 */
describe('ManagedRuntime build caching', () => {
  describe('Given a layer that counts its own construction', () => {
    test('When the context is resolved twice Then the layer is built once', async () => {
      const builds: string[] = []
      class Probe extends Context.Service<Probe, { readonly value: number }>()('Probe') {}
      const ProbeLive = Layer.effect(
        Probe,
        Effect.sync(() => {
          builds.push('build')
          return Probe.of({ value: 42 })
        })
      )
      const runtime = ManagedRuntime.make(ProbeLive)

      const first = await runtime.context()
      const second = await runtime.context()

      // Identity, not just equality: a rebuild would hand back a new context.
      expect(first).toBe(second)
      expect(builds).toHaveLength(1)

      await runtime.dispose()
    })
  })
})

describe('createDomainRuntime', () => {
  describe('Given one server', () => {
    test('When its services are resolved twice Then the same context is returned', async () => {
      const runtime = createDomainRuntime(undefined)

      const first = await runtime.context()
      const second = await runtime.context()

      expect(first).toBe(second)

      await runtime.dispose()
    })
  })

  describe('Given two servers in one process', () => {
    test('When each resolves its services Then they share no context', async () => {
      const a = createDomainRuntime(undefined)
      const b = createDomainRuntime(undefined)

      const contextA = await a.context()
      const contextB = await b.context()

      // The in-process E2E contract: a second `createServer` must get a FRESH
      // runtime, never one frozen on the first app's config.
      expect(contextA).not.toBe(contextB)

      await a.dispose()
      await b.dispose()
    })
  })

  describe('Given two servers in one process, each with a listener bound', () => {
    test('When one installs its handler Then the other has none, and stopping it uninstalls it', async () => {
      const a = createDomainRuntime(undefined)
      const b = createDomainRuntime(undefined)
      const stateA = Context.get(await a.context(), ServerState)
      const stateB = Context.get(await b.context(), ServerState)

      // Each server has its own state, and so its own slot: never the last listener's.
      expect(stateA).not.toBe(stateB)
      installSelfRequestHandler(stateA.selfRequest, {
        fetch: () => new Response('a'),
        maxRequestBodySize: 1024,
      })
      expect(hasSelfRequestHandler(stateA.selfRequest)).toBe(true)
      expect(hasSelfRequestHandler(stateB.selfRequest)).toBe(false)

      // A stopped server no longer answers that it serves requests.
      await a.dispose()
      expect(hasSelfRequestHandler(stateA.selfRequest)).toBe(false)

      await b.dispose()
    })
  })

  describe('Given a server a --watch restart replaces', () => {
    /** A metered provider with an hour-long window, so a spent window never reopens in a test. */
    const METERED_ENV = { AI_PROVIDER: 'openai', AI_CHAT_RATE_WINDOW: '3600' }
    const appId = `restart-carry-${crypto.randomUUID()}`
    const spendWindow = (state: ServerStateShape) =>
      Effect.runPromise(
        Effect.forEach(
          Array.from({ length: METERED_REFINEMENT_BUDGET }),
          () => state.refinementPacing.pace(appId, METERED_ENV, Effect.void),
          { concurrency: REFINEMENT_MAX_CONCURRENT, discard: true }
        )
      )
    const nextStart = (state: ServerStateShape) =>
      Effect.runPromise(
        state.refinementPacing
          .pace(appId, METERED_ENV, Effect.succeed('started'))
          .pipe(Effect.timeoutOption(Duration.millis(200)))
      )

    test('When the restart boot is given its state Then the retention clock and the pacing window carry over, and a plain boot starts fresh', async () => {
      const old = createDomainRuntime(undefined)
      const oldState = Context.get(await old.context(), ServerState)
      oldState.webhookRetention.at = 1_700_000_000_000
      await spendWindow(oldState)
      installSelfRequestHandler(oldState.selfRequest, {
        fetch: () => new Response('old'),
        maxRequestBodySize: 1024,
      })
      await old.dispose()

      const restarted = createDomainRuntime(undefined, undefined, undefined, {
        carriedState: oldState,
      })
      const restartedState = Context.get(await restarted.context(), ServerState)
      const fresh = createDomainRuntime(undefined)
      const freshState = Context.get(await fresh.context(), ServerState)

      // Carried: the clock's value, and a window still spent.
      expect(restartedState.webhookRetention.at).toBe(1_700_000_000_000)
      expect(await nextStart(restartedState)).toEqual(Option.none())
      // The handler slot is never carried: the old one was emptied on its
      // dispose, and the restarted server starts with an empty one of its own.
      expect(hasSelfRequestHandler(oldState.selfRequest)).toBe(false)
      expect(restartedState.selfRequest).not.toBe(oldState.selfRequest)
      expect(hasSelfRequestHandler(restartedState.selfRequest)).toBe(false)
      // A plain boot: a fresh clock and an open window.
      expect(freshState.webhookRetention.at).toBe(0)
      expect(await nextStart(freshState)).toEqual(Option.some('started'))

      await restarted.dispose()
      await fresh.dispose()
    })
  })

  describe('Given a disposed runtime', () => {
    test('When it is run again Then it refuses instead of serving stale services', async () => {
      const runtime = createDomainRuntime(undefined)
      await runtime.context()
      await runtime.dispose()

      const outcome = await runtime
        .runPromise(Effect.succeed('unreachable'))
        .then(() => 'resolved' as const)
        .catch(() => 'rejected' as const)

      expect(outcome).toBe('rejected')
    })
  })
})

describe('provideDomain', () => {
  describe('Given a Hono app carrying a published context', () => {
    test('When two requests run a program requiring a service Then both are served from one build', async () => {
      const runtime = createDomainRuntime(undefined)
      const context = await runtime.context()

      const seen: unknown[] = []
      const app = new Hono()
      app.use('*', domainContextMiddleware(context))
      app.get('/probe', async (c) => {
        const label = await Effect.runPromise(
          provideDomain(
            c,
            Effect.gen(function* () {
              const logger = yield* Logger
              return typeof logger.info
            })
          )
        )
        // Through the real read path — the same call `provideDomain` makes.
        // The variable the context travels in is module-private on purpose, so
        // there is no `c.get('…')` to reach for here.
        seen.push(requireDomainContext(c))
        return c.text(label)
      })

      const first = await app.fetch(new Request('http://localhost/probe'))
      const second = await app.fetch(new Request('http://localhost/probe'))

      expect(await first.text()).toBe('function')
      expect(await second.text()).toBe('function')
      // THE MEASUREMENT: both requests were served the very same resolved
      // context object. A per-request layer build would necessarily produce two.
      expect(seen).toHaveLength(2)
      expect(seen[0]).toBe(seen[1])

      await runtime.dispose()
    })
  })

  describe('Given a request no server published services to', () => {
    test('When a program needs them Then it fails by name rather than as a missing-service defect', async () => {
      const app = new Hono()
      app.get('/probe', async (c) => {
        const program = Effect.gen(function* () {
          const logger = yield* Logger
          return typeof logger.info
        })
        // `provideDomain` throws SYNCHRONOUSLY, before the program is handed to
        // a runtime — so the `runPromise` below is never reached. It is written
        // as a real run rather than a discarded call so no Effect is left
        // floating, which is itself a diagnostic the gate refuses.
        return c.text(await Effect.runPromise(provideDomain(c, program)))
      })
      app.onError((error, c) => c.text(error.message, 500))

      const response = await app.fetch(new Request('http://localhost/probe'))

      expect(response.status).toBe(500)
      expect(await response.text()).toContain('No domain services on this request')
    })
  })
})

/**
 * The runtime's scope owns every resource with a lifetime.
 *
 * `createStopEffect` names no disposers: the cron scheduler and the two pg
 * listeners all hang off this runtime's scope, so
 * "does `dispose()` actually release them?" is a property of the RUNTIME rather
 * than of any one of them. The cron scheduler is the one with observable state
 * from here (the two pg listeners are inert without a Postgres URL, and their
 * own contracts are pinned in `database/ai-*-listener.test.ts`).
 */
describe('the runtime scope owns the scheduled jobs', () => {
  describe('Given two servers in one process', () => {
    test('When one is disposed Then the other keeps its armed jobs', async () => {
      const a = createDomainRuntime(undefined)
      const b = createDomainRuntime(undefined)

      const arm = (jobId: string) =>
        Effect.gen(function* () {
          const scheduler = yield* CronScheduler
          yield* scheduler.schedule('* * * * *', () => Effect.void, { jobId })
          return yield* scheduler.listJobs
        })

      // The SAME job id on both, which a module-level registry would collapse
      // into one entry — and one interruption.
      expect(await a.runPromise(arm('nightly'))).toHaveLength(1)
      expect(await b.runPromise(arm('nightly'))).toHaveLength(1)

      await a.dispose()

      const survivors = await b.runPromise(
        Effect.gen(function* () {
          const scheduler = yield* CronScheduler
          return yield* scheduler.listJobs
        })
      )
      expect(survivors).toHaveLength(1)

      await b.dispose()
    })
  })

  describe('Given a runtime with an armed job', () => {
    test('When it is disposed Then the registry is released with no explicit disposer', async () => {
      const runtime = createDomainRuntime(undefined)
      await runtime.runPromise(
        Effect.gen(function* () {
          const scheduler = yield* CronScheduler
          yield* scheduler.schedule('* * * * *', () => Effect.void, { jobId: 'sweep' })
        })
      )

      // `dispose()` is the whole teardown. Nothing here calls a cron disposer,
      // because there is none to call.
      await runtime.dispose()

      const outcome = await runtime
        .runPromise(
          Effect.gen(function* () {
            const scheduler = yield* CronScheduler
            return yield* scheduler.listJobs
          })
        )
        .then(() => 'resolved' as const)
        .catch(() => 'rejected' as const)

      expect(outcome).toBe('rejected')
    })
  })
})
