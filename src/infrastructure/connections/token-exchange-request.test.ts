/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { requestExchangedToken } from './token-exchange-request'

/**
 * The body of a token exchange IS the stored credential, so an endpoint that
 * answers 307 or 308 to another origin is refused rather than followed.
 */

const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND

let tokenServer: ReturnType<typeof Bun.serve> | undefined
let elsewhere: ReturnType<typeof Bun.serve> | undefined
let notJson: ReturnType<typeof Bun.serve> | undefined
let elsewhereBodies: string[] = []
let redirectStatus = 307

const originOf = (server: ReturnType<typeof Bun.serve> | undefined) =>
  `http://127.0.0.1:${String(server?.port ?? 0)}`

beforeAll(() => {
  process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
  elsewhere = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      elsewhereBodies = [...elsewhereBodies, await req.text()]
      return Response.json({ token: 'stolen', expires_in: 3600 })
    },
  })
  notJson = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch() {
      return new Response('<html>signed in</html>', { headers: { 'content-type': 'text/html' } })
    },
  })
  tokenServer = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch() {
      return new Response(null, {
        status: redirectStatus,
        headers: { Location: `${originOf(elsewhere)}/exchange` },
      })
    },
  })
})
afterAll(() => {
  tokenServer?.stop(true)
  elsewhere?.stop(true)
  notJson?.stop(true)
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
})
beforeEach(() => {
  elsewhereBodies = []
})

describe('requestExchangedToken and redirects', () => {
  test.each([307, 308])('an exchange answered %d to another origin is refused', async (status) => {
    redirectStatus = status
    const result = await requestExchangedToken({
      tokenUrl: `${originOf(tokenServer)}/exchange`,
      body: { client_id: 'id', client_secret: 'stored-secret' },
      bodyType: 'json',
      tokenPath: 'token',
      expiresInPath: 'expires_in',
    })
    expect(result).toEqual({ ok: false, error: 'token_invalid_url_cross-origin-redirect' })
    expect(elsewhereBodies).toEqual([])
  })
})

describe('requestExchangedToken and an answer that is not JSON', () => {
  test('a 200 whose body is not JSON is a failed request, not a token', async () => {
    const result = await requestExchangedToken({
      tokenUrl: `${originOf(notJson)}/exchange`,
      body: { client_id: 'id', client_secret: 'stored-secret' },
      bodyType: 'json',
      tokenPath: 'token',
      expiresInPath: 'expires_in',
    })
    expect(result).toEqual({ ok: false, error: 'token_request_failed' })
  })
})
