/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { checkMcpAccessToken, claimsRefusal, mcpTokenChallenge } from './mcp-token-check'
import type { McpTokenCheckAuth } from './mcp-token-check'

const expected = {
  issuer: 'https://crm.example.com/api/auth',
  audience: 'https://crm.example.com/mcp',
}
const NOW_MS = 1_800_000_000_000
const NOW = NOW_MS / 1000
const valid = { iss: expected.issuer, aud: expected.audience, exp: NOW + 60, sub: 'u1' }

describe('claimsRefusal()', () => {
  test('passes a token for this resource, from this issuer, not expired', () => {
    expect(claimsRefusal(valid, expected, NOW_MS)).toBeUndefined()
    expect(claimsRefusal({ ...valid, aud: ['other', expected.audience] }, expected, NOW_MS)).toBe(
      undefined
    )
  })

  test('refuses another issuer, another audience, an expired or never-expiring token', () => {
    expect(
      claimsRefusal({ ...valid, iss: 'https://evil.example/api/auth' }, expected, NOW_MS)
    ).toBe('unexpected "iss" claim value')
    expect(claimsRefusal({ ...valid, aud: 'https://other.example/mcp' }, expected, NOW_MS)).toBe(
      'unexpected "aud" claim value'
    )
    expect(claimsRefusal({ ...valid, exp: NOW }, expected, NOW_MS)).toBe('token expired')
    expect(claimsRefusal({ ...valid, exp: undefined }, expected, NOW_MS)).toBe('token expired')
    expect(claimsRefusal({ ...valid, nbf: NOW + 30 }, expected, NOW_MS)).toBe('token not yet valid')
  })
})

describe('mcpTokenChallenge()', () => {
  test('a request with no token gets 401 and the resource document pointer, no error code', () => {
    const response = mcpTokenChallenge(new Request('http://10.0.0.5/mcp'), expected.audience)
    const challenge = response.headers.get('www-authenticate') ?? ''

    expect(response.status).toBe(401)
    expect(challenge).toContain(
      'resource_metadata="https://crm.example.com/.well-known/oauth-protected-resource/mcp"'
    )
    expect(challenge).not.toContain('invalid_token')
  })

  test('a failed token also gets error="invalid_token"', () => {
    const request = new Request('http://10.0.0.5/mcp', { headers: { authorization: 'Bearer x' } })
    const response = mcpTokenChallenge(request, expected.audience, { description: 'bad' })

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toContain('error="invalid_token"')
  })

  test('a failed DPoP proof names invalid_dpop_proof in a DPoP challenge', () => {
    const request = new Request('http://10.0.0.5/mcp', { headers: { authorization: 'DPoP x' } })
    const response = mcpTokenChallenge(request, expected.audience, {
      description: 'DPoP proof htu mismatch',
      code: 'invalid_dpop_proof',
    })
    const challenge = response.headers.get('www-authenticate') ?? ''

    expect(response.status).toBe(401)
    expect(challenge).toStartWith('DPoP error="invalid_dpop_proof"')
    expect(challenge).not.toContain('invalid_token')
  })

  test('the JSON-RPC error message says why the token failed', async () => {
    const request = new Request('http://10.0.0.5/mcp', { headers: { authorization: 'Bearer x' } })
    const response = mcpTokenChallenge(request, expected.audience, { description: 'token expired' })
    const body = (await response.json()) as { readonly error: { readonly message: string } }

    expect(body.error.message).toBe('token expired')
  })
})

const authAnswering = (answer: () => Promise<unknown>): McpTokenCheckAuth => ({
  api: { oauth2Introspect: answer },
  $context: Promise.resolve({}),
})

const bearer = (token: string) =>
  new Request('http://intranet.example.org/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  })

describe('checkMcpAccessToken()', () => {
  test('an inactive token is refused 401, and the provider is asked in-process', async () => {
    const asked: unknown[] = []
    const auth = authAnswering(async () => {
      asked.push('introspect')
      return { active: false }
    })

    const result = await checkMcpAccessToken(auth, bearer('nope'), expected, expected.audience)

    expect(asked).toEqual(['introspect'])
    expect(result.verified).toBe(false)
    if (!result.verified) expect(result.response.status).toBe(401)
  })

  test('an unexpected failure is thrown, not answered as a refused token', async () => {
    const auth = authAnswering(async () => {
      throw new Error('database down')
    })

    await expect(
      checkMcpAccessToken(auth, bearer('t'), expected, expected.audience)
    ).rejects.toThrow('database down')
  })

  test("the provider refusing this server's own client is thrown, not answered 401", async () => {
    const auth = authAnswering(async () => {
      throw new APIError('UNAUTHORIZED', {
        error: 'invalid_client',
        error_description: 'client is disabled',
      })
    })

    await expect(
      checkMcpAccessToken(auth, bearer('t'), expected, expected.audience)
    ).rejects.toThrow('client is disabled')
  })

  test('any other provider 4xx is a refused token: 401', async () => {
    const auth = authAnswering(async () => {
      throw new APIError('BAD_REQUEST', { error: 'invalid_request', error_description: 'bad' })
    })

    const result = await checkMcpAccessToken(auth, bearer('t'), expected, expected.audience)

    expect(result.verified).toBe(false)
    if (!result.verified) expect(result.response.status).toBe(401)
  })
})
