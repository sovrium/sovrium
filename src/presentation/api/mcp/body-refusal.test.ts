/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { mcpBodyRefusalFor } from './body-refusal'

const answered = async (env: Record<string, string>, path: string): Promise<Response> => {
  const refusal = mcpBodyRefusalFor(env)
  return new Hono()
    .post('*', (c) => refusal(c) ?? c.text('not mine', 200))
    .request(path, { method: 'POST' })
}

describe('a body refused at the MCP endpoint', () => {
  test('is answered as a JSON-RPC error, wherever the endpoint is mounted', async () => {
    const response = await answered(
      { MCP_ENABLED: 'true', MCP_MOUNT_PATH: '/assistant' },
      '/assistant'
    )
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({
      jsonrpc: '2.0',
      error: { message: 'Payload too large' },
    })
  })

  test('any other address, or an instance serving no MCP, is left to its own refusal', async () => {
    expect(await (await answered({ MCP_ENABLED: 'true' }, '/api/tables')).text()).toBe('not mine')
    expect(await (await answered({}, '/mcp')).text()).toBe('not mine')
  })
})
