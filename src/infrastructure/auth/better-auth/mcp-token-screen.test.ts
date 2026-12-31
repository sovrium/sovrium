/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { failureVerdict, screenMcpAccessToken } from './mcp-token-screen'

const joseError = (code: string, claim?: string) =>
  Object.assign(new Error(code), { code, ...(claim === undefined ? {} : { claim }) })

describe('failureVerdict', () => {
  test('an expired token was signed here: its signature, issuer and audience held', () => {
    expect(failureVerdict(joseError('ERR_JWT_EXPIRED', 'exp'))).toBe('expired')
  })

  test('a token not yet valid was signed here too', () => {
    expect(failureVerdict(joseError('ERR_JWT_CLAIM_VALIDATION_FAILED', 'nbf'))).toBe(
      'not-yet-valid'
    )
  })

  test('a wrong issuer or audience is foreign', () => {
    expect(failureVerdict(joseError('ERR_JWT_CLAIM_VALIDATION_FAILED', 'iss'))).toBe('foreign')
    expect(failureVerdict(joseError('ERR_JWT_CLAIM_VALIDATION_FAILED', 'aud'))).toBe('foreign')
  })

  test('a bad signature, an unknown key, a malformed token are foreign', () => {
    expect(failureVerdict(joseError('ERR_JWS_SIGNATURE_VERIFICATION_FAILED'))).toBe('foreign')
    expect(failureVerdict(joseError('ERR_JWKS_NO_MATCHING_KEY'))).toBe('foreign')
    expect(failureVerdict(joseError('ERR_JWS_INVALID'))).toBe('foreign')
    expect(failureVerdict(new TypeError('not base64url'))).toBe('foreign')
  })

  test('a key store that could not be read says nothing about the token', () => {
    expect(failureVerdict(joseError('ERR_JWKS_TIMEOUT'))).toBe('unsure')
    expect(failureVerdict(new Error('JWKS fetch failed'))).toBe('unsure')
    expect(failureVerdict('broken')).toBe('unsure')
  })
})

const withAuthorization = (value?: string) =>
  new Request('https://app.example/mcp', {
    method: 'POST',
    headers: value === undefined ? {} : { authorization: value },
  })

describe('screenMcpAccessToken without verifying anything', () => {
  const expected = { issuer: 'https://app.example', audience: 'https://app.example/mcp' }
  const auth = { $context: Promise.resolve({}) }

  test('no authorization header is absent', async () => {
    expect((await screenMcpAccessToken(auth, withAuthorization(), expected)).kind).toBe('absent')
  })

  test('a scheme other than Bearer or DPoP is foreign, with the challenge', async () => {
    const screened = await screenMcpAccessToken(
      auth,
      withAuthorization('Basic Zm9vOmJhcg=='),
      expected
    )
    expect(screened.kind).toBe('foreign')
    if (screened.kind === 'foreign') {
      expect(screened.response.status).toBe(401)
      expect(screened.response.headers.get('www-authenticate')).toContain('resource_metadata=')
    }
  })
})
