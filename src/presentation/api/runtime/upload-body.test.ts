/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { uploadDeadline, uploadDeadlineOf } from '@/presentation/api/middleware/upload-deadline'
import { readUploadBody, storeUnlessCut } from '@/presentation/api/runtime/upload-body'
import type { Context } from 'hono'

/** Resolves once `signal` is aborted. */
const abortOf = (signal: AbortSignal): Promise<void> =>
  signal.aborted
    ? Promise.resolve()
    : new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))

/**
 * An upload route as the two real ones are built: the body read to its end
 * under its deadline, then a store call made through {@link storeUnlessCut}.
 * `beforeStore` runs between the two, where a cut can land.
 */
const uploadRoute = (input: {
  readonly stallMs: number
  readonly ceilingMs: number
  readonly beforeStore: (c: Context) => Promise<void>
}) => {
  const state = { stores: 0 }
  const handled = Promise.withResolvers<Response>()
  const app = new Hono()
  app.post(
    '/api/buckets/:bucket/files',
    uploadDeadline(input.stallMs, input.ceilingMs),
    async (c) => {
      const end = await readUploadBody(c, () => undefined)
      expect(end.kind).toBe('ended')
      await input.beforeStore(c)
      const answer = await Effect.runPromise(
        storeUnlessCut(
          c,
          Effect.sync(() => {
            state.stores += 1
            return c.json({ stored: true }, 201)
          })
        )
      )
      handled.resolve(answer)
      return answer
    }
  )
  return { app, state, handled: handled.promise }
}

/** Post an upload as the listener hands one on, with the idle guard's cut signal in `env`. */
const post = (app: Hono, idleCut?: AbortSignal) =>
  app.fetch(
    new Request('http://localhost/api/buckets/uploads/files', {
      method: 'POST',
      body: 'a floor plan',
    }),
    { idleCut }
  )

describe('storeUnlessCut: a cut upload is never stored', () => {
  test('the ceiling firing after the body arrived, before the store, answers 504 and stores nothing', async () => {
    const route = uploadRoute({
      stallMs: 60_000,
      ceilingMs: 50,
      beforeStore: (c) => abortOf(uploadDeadlineOf(c)?.signal ?? new AbortController().signal),
    })
    const response = await post(route.app)
    expect(response.status).toBe(504)
    await route.handled
    expect(route.state.stores).toBe(0)
  })

  test("the idle guard's cut after the body arrived, before the store, stores nothing", async () => {
    const cut = new AbortController()
    const route = uploadRoute({
      stallMs: 60_000,
      ceilingMs: 60_000,
      beforeStore: async () => {
        cut.abort()
      },
    })
    void post(route.app, cut.signal)
    await route.handled
    expect(route.state.stores).toBe(0)
  })

  test('an upload no cut reached is stored once', async () => {
    const route = uploadRoute({
      stallMs: 60_000,
      ceilingMs: 60_000,
      beforeStore: async () => undefined,
    })
    const response = await post(route.app)
    expect(response.status).toBe(201)
    expect(route.state.stores).toBe(1)
  })
})
