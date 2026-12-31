/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { verifyOAuthQueryParams } from '@better-auth/oauth-provider'
import { makeSignature } from 'better-auth/crypto'
import { describe, expect, test } from 'bun:test'
import { withMailedRequest } from '@/domain/models/app/auth/authorize-resume-service'
import { buildMailedAuthorizeRequestPlugin, mailedLinkTarget } from './mailed-authorize-request'

const SECRET = 'a-test-secret-of-at-least-thirty-two-characters'
const BASE = 'http://localhost:3000'
const NOW = Date.now()

/** A request signed as the authorize endpoint signs it (canonical order, every name listed). */
async function signedRequest(overrides: Record<string, string> = {}): Promise<string> {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: 'claude',
    redirect_uri: 'http://localhost:33418/callback',
    state: 'state-1',
    code_challenge: 'challenge',
    code_challenge_method: 'S256',
    exp: String(Math.floor(NOW / 1000) + 600),
    ...overrides,
  })
  const names = [...new Set([...params.keys(), 'ba_param'])].sort()
  names.forEach((name) => params.append('ba_param', name))
  const canonical = new URLSearchParams(
    [...params].sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
  )
  params.set('sig', await makeSignature(canonical.toString(), SECRET))
  return params.toString()
}

const verify = (request: string) => verifyOAuthQueryParams(request, SECRET)

const answer = (location: string, opened = true) => ({
  location,
  baseURL: BASE,
  opened,
  verify,
  nowMs: NOW,
})

describe('mailedLinkTarget', () => {
  test('a link carrying a request this server signed continues it at the authorize endpoint', async () => {
    const request = await signedRequest()
    const target = await mailedLinkTarget(answer(withMailedRequest('/welcome', request)))
    expect(target?.startsWith('/api/auth/oauth2/authorize?')).toBe(true)
    const query = new URLSearchParams(target?.split('?')[1])
    expect(query.get('client_id')).toBe('claude')
    expect(query.get('state')).toBe('state-1')
    expect(query.has('sig')).toBe(false)
  })

  test('an altered request is dropped: the way back alone', async () => {
    const request = new URLSearchParams(await signedRequest())
    request.set('state', 'state-of-another-client')
    const location = `${BASE}${withMailedRequest('/welcome?tab=1', request.toString())}`
    expect(await mailedLinkTarget(answer(location))).toBe('/welcome?tab=1')
  })

  test('a forged signature is dropped', async () => {
    const request = new URLSearchParams(await signedRequest())
    request.set('sig', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
    expect(await mailedLinkTarget(answer(withMailedRequest('/welcome', request.toString())))).toBe(
      '/welcome'
    )
  })

  test('a request past its lifetime is dropped', async () => {
    const request = await signedRequest({ exp: String(Math.floor(NOW / 1000) - 1) })
    expect(await mailedLinkTarget(answer(withMailedRequest('/welcome', request)))).toBe('/welcome')
  })

  test('a link that opened no session continues nothing', async () => {
    const request = await signedRequest()
    expect(await mailedLinkTarget(answer(withMailedRequest('/welcome', request), false))).toBe(
      '/welcome'
    )
  })

  test('a request signed with another secret is dropped', async () => {
    const request = await signedRequest()
    const target = await mailedLinkTarget({
      ...answer(withMailedRequest('/welcome', request)),
      verify: (carried) => verifyOAuthQueryParams(carried, 'another-secret-of-thirty-two-chars!!'),
    })
    expect(target).toBe('/welcome')
  })

  test('the request continues only at this app’s own authorize endpoint, whatever the way back names', async () => {
    const request = await signedRequest({ redirect_uri: 'https://evil.example/steal' })
    const target = await mailedLinkTarget(
      answer(withMailedRequest('https://evil.example/elsewhere', request))
    )
    expect(target?.startsWith('/api/auth/oauth2/authorize?')).toBe(true)
  })

  test('a link carrying nothing is left as it answered', async () => {
    expect(await mailedLinkTarget(answer('/welcome'))).toBeUndefined()
  })
})

describe('buildMailedAuthorizeRequestPlugin', () => {
  test('reads the followed sign-in link and the address confirmation, and nothing else, on an app with sign-in', () => {
    expect(buildMailedAuthorizeRequestPlugin(undefined)).toEqual([])
    const [plugin] = buildMailedAuthorizeRequestPlugin({ strategies: [] } as never)
    const [hook] = plugin?.hooks.after ?? []
    const matches = (path: string) => hook?.matcher({ path })
    expect(matches('/magic-link/verify')).toBe(true)
    expect(matches('/verify-email')).toBe(true)
    expect(matches('/sign-in/email')).toBe(false)
  })
})
