/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readUserInfoFor, USERINFO_TIMEOUT_MS, type TimedFetch } from './platform-sso-userinfo'

const URL = 'https://cloud.example/api/auth/oauth2/userinfo'
const SUB = 'cloud-user-owner'

/** A fetch answering `body` with `status`, recording what it was asked. */
const answering = (body: unknown, status = 200) => {
  const asked: { url: string; init: Readonly<Omit<RequestInit, 'signal'>>; timeout: number }[] = []
  const fetcher: TimedFetch = async (url, init, timeout) => {
    asked.push({ url, init, timeout })
    return new Response(JSON.stringify(body), { status })
  }
  return { fetcher, asked }
}

/** A fetch that never answers in time (aborted by its timeout). */
const failing: TimedFetch = () => Promise.reject(new Error('aborted'))

describe('readUserInfoFor', () => {
  test('keeps the claims of an answer naming the verified subject, asked with the bearer under a timeout', async () => {
    const { fetcher, asked } = answering({ sub: SUB, email: 'owner@atelier.example' })
    const outcome = await readUserInfoFor({ url: URL, accessToken: 'at-1', sub: SUB }, fetcher)
    expect(outcome).toEqual({ claims: { sub: SUB, email: 'owner@atelier.example' } })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.url).toBe(URL)
    expect((asked[0]?.init.headers as Record<string, string>)['authorization']).toBe('Bearer at-1')
    expect(asked[0]?.timeout).toBe(USERINFO_TIMEOUT_MS)
    expect(asked[0]?.init.redirect).toBe('error')
  })

  test('refuses an answer naming another subject', async () => {
    const { fetcher } = answering({ sub: 'cloud-user-colleague', email: 'clara@atelier.example' })
    expect(await readUserInfoFor({ url: URL, accessToken: 'at-1', sub: SUB }, fetcher)).toEqual({
      refused: 'subject mismatch',
    })
  })

  test('refuses an answer with no subject at all', async () => {
    const { fetcher } = answering({ email: 'owner@atelier.example' })
    expect(await readUserInfoFor({ url: URL, accessToken: 'at-1', sub: SUB }, fetcher)).toEqual({
      refused: 'subject mismatch',
    })
  })

  test('an error status, a body that is not an object or a failed fetch is unreachable', async () => {
    for (const fetcher of [
      answering({ sub: SUB }, 401).fetcher,
      answering(['not', 'an', 'object']).fetcher,
      failing,
    ]) {
      expect(await readUserInfoFor({ url: URL, accessToken: 'at-1', sub: SUB }, fetcher)).toEqual({
        refused: 'unreachable',
      })
    }
  })

  test('without an access token nothing is asked', async () => {
    const { fetcher, asked } = answering({ sub: SUB })
    expect(await readUserInfoFor({ url: URL, accessToken: undefined, sub: SUB }, fetcher)).toEqual({
      refused: 'no access token',
    })
    expect(asked).toHaveLength(0)
  })
})
