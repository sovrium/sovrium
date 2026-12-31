/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { SELF_DISPATCH_ENV_KEY } from '@/application/ports/services/app-self-dispatch'
import { holdsLoopRefusal, loopRefusalStatus } from './loop-refusal-status'

const LOOP =
  "Stopped a record-event loop: this create in 'cases' would start its record automations 5 automation writes deep, past the depth limit of 4."

const refused = {
  jsonrpc: '2.0',
  id: 1,
  error: { code: -32_603, message: LOOP, data: { code: 'RECORD_EVENT_DEPTH_LIMIT' } },
}
const otherError = {
  jsonrpc: '2.0',
  id: 2,
  error: { code: -32_603, message: 'Resource not found' },
}
const success = {
  jsonrpc: '2.0',
  id: 3,
  result: { content: [{ type: 'text', text: 'RECORD_EVENT_DEPTH_LIMIT' }] },
}

/** The MCP mount answering `body`, behind the middleware. */
const mcpAnswering = (body: unknown) =>
  new Hono().use('/mcp', loopRefusalStatus).post('/mcp', (c) => c.json(body as object, 200))

const MARKED = { [SELF_DISPATCH_ENV_KEY]: { callDepth: 1 } }

const answer = async (body: unknown, env?: unknown) => {
  const response = await mcpAnswering(body).request('/mcp', { method: 'POST' }, env)
  return { status: response.status, body: await response.json() }
}

describe('the status of an MCP answer to a request the app sent to itself', () => {
  test('is 409 when a tool call was refused at the record-event depth limit, the body unchanged', async () => {
    expect(await answer(refused, MARKED)).toEqual({ status: 409, body: refused })
  })

  test('is 409 when any call of a batch was refused at the limit', async () => {
    const batch = [success, refused]
    expect(await answer(batch, MARKED)).toEqual({ status: 409, body: batch })
  })

  test('stays 200 for every other error, and for a result whatever its text says', async () => {
    expect((await answer(otherError, MARKED)).status).toBe(200)
    expect((await answer(success, MARKED)).status).toBe(200)
  })

  test('stays 200 for a request from outside, even refused at the limit', async () => {
    expect(await answer(refused)).toEqual({ status: 200, body: refused })
    expect((await answer(refused, { [SELF_DISPATCH_ENV_KEY]: { callDepth: 'x' } })).status).toBe(
      200
    )
  })

  test('reads the refusal only from the JSON-RPC error member', () => {
    expect(holdsLoopRefusal({ result: { data: { code: 'RECORD_EVENT_DEPTH_LIMIT' } } })).toBe(false)
    expect(holdsLoopRefusal(null)).toBe(false)
    expect(holdsLoopRefusal(refused)).toBe(true)
  })
})
