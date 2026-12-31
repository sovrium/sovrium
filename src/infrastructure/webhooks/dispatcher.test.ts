/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { deliverWebhook } from './dispatcher'

/**
 * A delivery's signature and its authentication headers are credentials: a
 * receiver that redirects to another origin hands the next origin the payload,
 * never them.
 */

const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND

let receiver: ReturnType<typeof Bun.serve> | undefined
let elsewhere: ReturnType<typeof Bun.serve> | undefined
let elsewhereHeaders: Headers[] = []

const originOf = (server: ReturnType<typeof Bun.serve> | undefined) =>
  `http://127.0.0.1:${String(server?.port ?? 0)}`

beforeAll(() => {
  process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
  elsewhere = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      elsewhereHeaders = [...elsewhereHeaders, req.headers]
      return new Response('ok')
    },
  })
  receiver = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch() {
      return new Response(null, {
        status: 307,
        headers: { Location: `${originOf(elsewhere)}/hook` },
      })
    },
  })
})
afterAll(() => {
  receiver?.stop(true)
  elsewhere?.stop(true)
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
})
beforeEach(() => {
  elsewhereHeaders = []
})

describe('deliverWebhook and a redirect to another origin', () => {
  test('drops the signature and the authentication headers', async () => {
    const result = await deliverWebhook(
      `${originOf(receiver)}/hook`,
      'record.created',
      { id: 1 },
      { secret: 'signing-secret', extraHeaders: { 'X-Api-Token': 'receiver-key' } }
    )
    expect(result['success']).toBe(true)
    expect(elsewhereHeaders).toHaveLength(1)
    expect(elsewhereHeaders[0]?.get('x-webhook-signature')).toBeNull()
    expect(elsewhereHeaders[0]?.get('x-api-token')).toBeNull()
    expect(elsewhereHeaders[0]?.get('x-webhook-event')).toBe('record.created')
  })
})
