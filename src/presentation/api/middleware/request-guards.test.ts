/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { apiGatewayTimeout } from './request-guards'

/** An app whose one route outlives a 30 ms `API_TIMEOUT_MS`, under the `/api/*` deadline. */
const slowApp = () => {
  const app = new Hono()
  app.use('/api/*', apiGatewayTimeout({ API_TIMEOUT_MS: '30' }))
  app.post('/api/slow', async (c) => {
    await Bun.sleep(200)
    return c.text('late')
  })
  app.onError((error, c) => c.text('error', error instanceof HTTPException ? error.status : 500))
  return app
}

const post = (app: Hono, env?: object) =>
  app.fetch(new Request('http://localhost/api/slow', { method: 'POST' }), env)

describe('the /api/* deadline and the listener guard', () => {
  test('served without the listener, the deadline answers 504', async () => {
    expect((await post(slowApp())).status).toBe(504)
  })

  test('the guard leaving the deadline to the route: 504, asked once', async () => {
    const asked: number[] = []
    const claimApiDeadline = () => {
      asked.push(1)
      return false
    }
    expect((await post(slowApp(), { claimApiDeadline })).status).toBe(504)
    expect(asked).toHaveLength(1)
  })

  test('the guard claiming the deadline: the route raises no 504 of its own', async () => {
    const asked: number[] = []
    const claimApiDeadline = () => {
      asked.push(1)
      return true
    }
    const errors: unknown[] = []
    const app = slowApp()
    app.onError((error, c) => {
      errors.push(error)
      return c.text('error', 500)
    })
    expect((await post(app, { claimApiDeadline })).status).toBe(503)
    expect(asked).toHaveLength(1)
    expect(errors).toEqual([])
  })
})
