/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { requestBodyDoor } from './request-body-door'
import type { RequestBodyRule } from '@/application/ports/contracts/request-body-rule'

const held: RequestBodyRule = { kind: 'held', maxBytes: 20, json: true, urlEncoded: false }

const app = () => {
  const asked = { times: 0 }
  const door = requestBodyDoor({
    ruleOf: () => {
      asked.times += 1
      return held
    },
    refuse: () => new Response('refused', { status: 413 }),
  })
  const hono = new Hono()
    .use('*', async (c, next) => {
      const arrival = await door.arrival(c, c.req.raw.signal)
      return arrival === 'refused' ? door.refuse(c) : next()
    })
    .use('*', door.link)
    .all('*', async (c) => c.text(await c.req.text()))
  return { hono, asked }
}

describe('the door every request body passes', () => {
  test('a body is judged once, and its route reads it whole', async () => {
    const { hono, asked } = app()
    const response = await hono.request('/any', { method: 'POST', body: '{"note":"dredging"}' })
    expect(await response.text()).toBe('{"note":"dredging"}')
    expect(asked.times).toBe(1)
  })

  test('a refused one never reaches its route', async () => {
    const { hono } = app()
    const response = await hono.request('/any', { method: 'POST', body: 'x'.repeat(21) })
    expect(response.status).toBe(413)
  })

  test('a request with no body asks no rule', async () => {
    const { hono, asked } = app()
    expect((await hono.request('/any')).status).toBe(200)
    expect(asked.times).toBe(0)
  })

  test('the link alone holds a request nothing asked about before', async () => {
    const door = requestBodyDoor({
      ruleOf: () => held,
      refuse: () => new Response('refused', { status: 413 }),
    })
    const hono = new Hono().use('*', door.link).post('*', (c) => c.text('reached'))
    expect((await hono.request('/x', { method: 'POST', body: 'x'.repeat(21) })).status).toBe(413)
    expect((await hono.request('/x', { method: 'POST', body: '{}' })).status).toBe(200)
  })
})
