/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { refreshAccessToken, requestClientCredentialsToken } from './token-refresh'

/**
 * A token request carries the client secret or the refresh token in its body,
 * so a token endpoint that answers 307 or 308 to ANOTHER origin is refused
 * rather than followed: the other origin never sees the form. Two loopback
 * servers on two ports are two origins; the private-address opt-out lets the
 * guard reach them.
 */

const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND

let tokenServer: ReturnType<typeof Bun.serve> | undefined
let elsewhere: ReturnType<typeof Bun.serve> | undefined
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
      return Response.json({ access_token: 'stolen', expires_in: 3600 })
    },
  })
  tokenServer = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const { pathname } = new URL(req.url)
      if (pathname === '/same') return Response.json({ access_token: 'fresh', expires_in: 3600 })
      const location = pathname === '/moved-here' ? '/same' : `${originOf(elsewhere)}/token`
      return new Response(null, { status: redirectStatus, headers: { Location: location } })
    },
  })
})
afterAll(() => {
  tokenServer?.stop(true)
  elsewhere?.stop(true)
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
})
beforeEach(() => {
  elsewhereBodies = []
  redirectStatus = 307
})

const props = (path: string) => ({
  clientId: 'client',
  clientSecret: 'client-secret',
  tokenUrl: `${originOf(tokenServer)}${path}`,
  authenticationMethod: 'body' as const,
})

describe('token requests and redirects', () => {
  test.each([307, 308])('a refresh answered %d to another origin is refused', async (status) => {
    redirectStatus = status
    const result = await refreshAccessToken(props('/token'), 'refresh-secret')
    expect(result).toEqual({ ok: false, error: 'refresh_invalid_url_cross-origin-redirect' })
    expect(elsewhereBodies).toEqual([])
  })

  test('a client-credentials grant answered 307 to another origin is refused', async () => {
    const result = await requestClientCredentialsToken(props('/token'))
    expect(result).toEqual({ ok: false, error: 'token_invalid_url_cross-origin-redirect' })
    expect(elsewhereBodies).toEqual([])
  })

  test('a 307 within the same origin is still followed', async () => {
    const result = await refreshAccessToken(props('/moved-here'), 'refresh-secret')
    expect(result.ok).toBe(true)
  })
})
