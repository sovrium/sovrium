/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context as EffectContext, Data, Effect, Schema } from 'effect'
import { Hono } from 'hono'
import { markIngestRequest } from '@/infrastructure/logging/ingest-request-scope'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import {
  answerBeforeEnd,
  answerFailures,
  runEffect,
  runHandlerEffect,
  toErrorResponse,
} from './run-effect'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'
import type { Context } from 'hono'

/**
 * A stand-in Hono context.
 *
 * Dependency injection rather than `mock.module()`: mocking a module poisons
 * Bun's process-global registry for every other test file in the run (see
 * `@docs/infrastructure/testing/bun-test.md`). `toErrorResponse` takes its
 * context as a parameter, so a plain object with the three members it touches
 * is all that is required — and the test then exercises the real
 * `sanitizeError` and the real status table rather than a mock of either.
 * `runEffect` reads Hono's route match, so its tests route a real request
 * (`requestRunEffect` below).
 */
const makeContext = (raw = new Request('http://localhost/api/test')): Context => {
  const store = new Map<string, unknown>([['requestId', 'test-request-id']])
  return {
    get: (key: string) => store.get(key),
    req: { method: 'GET', path: '/api/test', raw },
    json: (body: unknown, status?: number) =>
      new Response(JSON.stringify(body), {
        status: status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  } as unknown as Context
}

class TableNotFoundError extends Data.TaggedError('TableNotFoundError')<{
  readonly tableName: string
}> {}

/**
 * The shape the shared renderer exists to enable: a ladder that keeps its own
 * semantic dispatch and hands everything unmatched to one shared renderer.
 */
const renderLadder = (failure: { readonly _tag: string }): Response =>
  failure._tag === 'SlugTaken'
    ? makeContext().json({ success: false, message: 'Taken', code: 'CONFLICT' }, 409)
    : toErrorResponse(makeContext(), failure)

const recordingReporter = () => {
  const reports: { readonly error: unknown; readonly url?: string; readonly method?: string }[] = []
  const report = (
    error: unknown,
    request?: { readonly url: string; readonly method: string }
  ): Promise<void> => {
    reports.push({ error, url: request?.url, method: request?.method })
    return Promise.resolve()
  }
  return { report, reports }
}

const requestDefect = async (path: string) =>
  new Hono()
    .use('*', domainContextMiddleware(EffectContext.empty() as unknown as DomainContext))
    .get('*', (c) => runHandlerEffect(c, Effect.die(new Error('the render broke'))))
    .onError((_error, c) => c.text('error page', 500))
    .request(path)

describe('runHandlerEffect defects', () => {
  test('on an API path the defect answers the sanitized envelope', async () => {
    const response = await requestDefect('/api/thing')

    expect(response.status).toBe(500)
    expect(((await response.json()) as { readonly code: string }).code).toBe('INTERNAL_ERROR')
  })

  test('on a page path the defect reaches the error boundary', async () => {
    const response = await requestDefect('/l/some-link')

    expect(response.status).toBe(500)
    expect(await response.text()).toBe('error page')
  })
})

describe('toErrorResponse reporting', () => {
  test('a server-side fault is reported with its request, as the error boundary reports it', async () => {
    const { report, reports } = recordingReporter()
    const fault = new Error('the store went away')

    const response = toErrorResponse(makeContext(), fault, report)

    expect(response.status).toBe(500)
    const body = (await response.json()) as { readonly requestId?: string }
    expect(body.requestId).toBe('test-request-id')
    expect(reports).toEqual([{ error: fault, url: 'http://localhost/api/test', method: 'GET' }])
  })

  test('a failure inside a declared trigger is reported exactly once, with its request', async () => {
    const { report, reports } = recordingReporter()
    const failure = {
      name: 'DrizzleQueryError',
      message: 'Failed query: update "parcels" set "deleted_at" = $1',
      query: 'update "parcels" set "deleted_at" = $1',
      params: [],
      cause: {
        name: 'PostgresError',
        code: 'ERR_POSTGRES_SERVER_ERROR',
        errno: '22P02',
        message: 'invalid input syntax for type integer: "P-HEAVY-7781"',
        where: 'PL/pgSQL function sovrium_trg_dddddddddddd.parcel_road() line 14 at RAISE',
      },
    }

    const response = toErrorResponse(makeContext(), failure, report)

    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('P-HEAVY-7781')
    expect(reports).toEqual([{ error: failure, url: 'http://localhost/api/test', method: 'GET' }])
    expect(reports[0]?.error).toBe(failure)
  })

  test('a refusal the caller earned is not reported', () => {
    const { report, reports } = recordingReporter()

    toErrorResponse(makeContext(), new TableNotFoundError({ tableName: 'orders' }), report)

    expect(reports).toEqual([])
  })

  test('a fault while serving a telemetry ingest request is not reported', () => {
    const { report, reports } = recordingReporter()
    const ingest = new Request('http://localhost/api/test')
    markIngestRequest(ingest)

    toErrorResponse(makeContext(ingest), new Error('the store went away'), report)

    expect(reports).toEqual([])
  })
})

describe('toErrorResponse', () => {
  test('renders a tagged domain error as the canonical envelope with its mapped status', async () => {
    const response = toErrorResponse(
      makeContext(),
      new TableNotFoundError({ tableName: 'invoices' })
    )

    expect(response.status).toBe(404)
    const body = (await response.json()) as Record<string, unknown>
    expect(body['success']).toBe(false)
    expect(body['code']).toBe('NOT_FOUND')
    expect(typeof body['message']).toBe('string')
  })

  test('never leaks an unrecognised error and answers the canonical 500', async () => {
    const response = toErrorResponse(
      makeContext(),
      new Error('SELECT * FROM auth.user WHERE id = $1 failed at /srv/app/db.ts:42')
    )

    expect(response.status).toBe(500)
    const body = (await response.json()) as Record<string, unknown>
    expect(body['code']).toBe('INTERNAL_ERROR')
    expect(JSON.stringify(body)).not.toContain('SELECT')
    expect(JSON.stringify(body)).not.toContain('/srv/app')
  })

  test('is composable: a route may match its own tags first and delegate the rest', () => {
    expect(renderLadder({ _tag: 'SlugTaken' }).status).toBe(409)
    expect(renderLadder(new TableNotFoundError({ tableName: 'x' })).status).toBe(404)
  })
})

/**
 * Answer one request through `runEffect` on a real Hono app.
 *
 * `runEffect` reads the templated route through Hono's own match result, which
 * only a routed request carries, so these tests route one rather than hand a
 * stand-in context.
 */
const requestRunEffect = (answer: (c: Context) => Promise<Response>): Promise<Response> =>
  Promise.resolve(new Hono().get('/api/test', answer).request('/api/test'))

describe('runEffect', () => {
  const bodySchema = Schema.Struct({ id: Schema.String, count: Schema.Finite })

  test('validates and returns the success value at the requested status', async () => {
    const response = await requestRunEffect((c) =>
      runEffect(c, Effect.succeed({ id: 'a', count: 1 }), bodySchema, 201)
    )

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ id: 'a', count: 1 })
  })

  test('a program that succeeds with nothing answers an empty JSON body, not a 500', async () => {
    const response = await requestRunEffect((c) => runEffect(c, Effect.void, undefined, 200))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/json')
    expect(await response.text()).toBe('')
  })

  test('maps a program failure through the sanitizer', async () => {
    const response = await requestRunEffect((c) =>
      runEffect(c, Effect.fail(new TableNotFoundError({ tableName: 'invoices' })), bodySchema)
    )

    expect(response.status).toBe(404)
    expect(((await response.json()) as Record<string, unknown>)['code']).toBe('NOT_FOUND')
  })

  test('a response that fails its own schema is a canonical 500, not a thrown defect', async () => {
    // The route's own contract failure is a typed failure: the answer is the
    // canonical 500 and the log line names the failing path.
    const response = await requestRunEffect((c) =>
      runEffect(
        c,
        // `count` is a string — a contract the route itself broke.
        Effect.succeed({ id: 'a', count: 'not-a-number' } as unknown as {
          id: string
          count: number
        }),
        bodySchema
      )
    )

    expect(response.status).toBe(500)
    const body = (await response.json()) as Record<string, unknown>
    expect(body['success']).toBe(false)
    expect(body['code']).toBe('INTERNAL_ERROR')
    // The half-valid value must never reach the wire.
    expect(body).not.toHaveProperty('count')
  })

  test('passes the success value straight through when no schema is supplied', async () => {
    const response = await requestRunEffect((c) => runEffect(c, Effect.succeed({ anything: true })))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ anything: true })
  })
})

describe('answerFailures', () => {
  test('answers a failure with the sanitized envelope and passes a response through', async () => {
    const c = makeContext()
    const failed = await Effect.runPromise(
      answerFailures(c, Effect.fail(new TableNotFoundError({ tableName: 'invoices' })))
    )
    expect(failed.status).toBe(404)
    const ok = await Effect.runPromise(answerFailures(c, Effect.succeed(new Response('ok'))))
    expect(await ok.text()).toBe('ok')
  })
})

describe('answerBeforeEnd', () => {
  test('answers with the response handed over while the program goes on', async () => {
    const order: string[] = []
    const release = Promise.withResolvers<void>()
    const answered = await answerBeforeEnd(async (handle) => {
      await Effect.runPromise(handle.answer(new Response('streamed')))
      order.push('answered')
      await release.promise
      order.push('ended')
      return new Response('ignored')
    })
    expect(await answered.text()).toBe('streamed')
    expect(order).toEqual(['answered'])
    release.resolve()
  })

  test('settles `ended` only once the program ended', async () => {
    const release = Promise.withResolvers<void>()
    const seen: Array<Promise<void>> = []
    const answered = await answerBeforeEnd(async (handle) => {
      seen.push(handle.ended)
      await Effect.runPromise(handle.answer(new Response('streamed')))
      await release.promise
      return new Response('ignored')
    })
    const endedFirst = await Promise.race([
      seen[0]?.then(() => 'ended'),
      Promise.resolve('pending'),
    ])
    expect(endedFirst).toBe('pending')
    release.resolve()
    await seen[0]
    expect(answered.status).toBe(200)
  })

  test('answers with the response the program ended with when it handed none over', async () => {
    const answered = await answerBeforeEnd(async () => new Response('refused', { status: 404 }))
    expect(answered.status).toBe(404)
  })
})
