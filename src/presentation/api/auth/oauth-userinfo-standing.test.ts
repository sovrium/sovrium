/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { presentedUserinfoToken } from './oauth-userinfo-standing'

const URL_ = 'http://localhost/api/auth/oauth2/userinfo'

const posted = (body: string, headers: Record<string, string> = {}) =>
  new Request(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body,
  })

describe('presentedUserinfoToken', () => {
  test('reads a Bearer or DPoP header, whatever its case', async () => {
    const bearer = new Request(URL_, { headers: { authorization: 'Bearer abc' } })
    const dpop = new Request(URL_, { headers: { authorization: 'dpop xyz' } })
    expect(await presentedUserinfoToken(bearer)).toBe('abc')
    expect(await presentedUserinfoToken(dpop)).toBe('xyz')
  })

  test('reads the LAST posted access_token, as the provider does', async () => {
    expect(await presentedUserinfoToken(posted('access_token=decoy&access_token=real'))).toBe(
      'real'
    )
  })

  test('reads nothing from a body on a GET', async () => {
    const get = new Request(`${URL_}?access_token=abc`)
    expect(await presentedUserinfoToken(get)).toBeUndefined()
  })

  test('reads nothing when the header names another scheme', async () => {
    const basic = posted('access_token=abc', { authorization: 'Basic Zm9vOmJhcg==' })
    expect(await presentedUserinfoToken(basic)).toBeUndefined()
  })

  test('reads nothing from an empty or missing field', async () => {
    expect(await presentedUserinfoToken(posted('access_token='))).toBeUndefined()
    expect(await presentedUserinfoToken(posted('other=1'))).toBeUndefined()
  })
})
