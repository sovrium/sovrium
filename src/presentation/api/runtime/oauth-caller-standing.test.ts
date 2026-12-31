/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  refusedOAuthCallerAnswer,
  withoutCredential,
  type OAuthSubjectRow,
} from './oauth-caller-standing'
import type { NetworkRefusal } from '@/presentation/api/middleware/account-gate'

const CHALLENGE = 'the answer to the same request with no token'

/** A route answering what the standing check decides, from the given peer address. */
const judge = async (
  auth: object,
  row: OAuthSubjectRow,
  peer: string,
  refusedHere?: (event: NetworkRefusal) => void
): Promise<{ readonly status: number; readonly body: string }> => {
  const app = new Hono().post('/mcp', async (c) => {
    const refused = await refusedOAuthCallerAnswer(
      c,
      { auth },
      { ...row, id: 'user-1' },
      { answerWithoutToken: async () => c.text(CHALLENGE, 401), refusedHere }
    )
    return refused ?? c.text('admitted')
  })
  const server = { requestIP: () => ({ address: peer, family: 'IPv4', port: 1 }) }
  const response = await app.request('/mcp', { method: 'POST' }, { server })
  return { status: response.status, body: await response.text() }
}

const admin: OAuthSubjectRow = { role: 'admin', twoFactorEnabled: true }
const officeOnly = { networkAccess: [{ roles: ['admin'], allow: ['203.0.113.0/24'] }] }

describe('refusedOAuthCallerAnswer', () => {
  test('admits a token from a network its account may use', async () => {
    expect(await judge(officeOnly, admin, '203.0.113.7')).toEqual({ status: 200, body: 'admitted' })
  })

  test('answers a token from another network as the same request without one', async () => {
    expect(await judge(officeOnly, admin, '198.51.100.9')).toEqual({ status: 401, body: CHALLENGE })
  })

  test('tells the security events once of a token a network rule ignored, on the api surface', async () => {
    const heard: NetworkRefusal[] = []
    const withEmail = { ...admin, email: 'paul@books.example' }
    await judge(officeOnly, withEmail, '198.51.100.9', (event) => heard.push(event))
    expect(heard).toHaveLength(1)
    expect(heard[0]).toMatchObject({
      name: 'auth.network.refused',
      outcome: 'failure',
      userId: 'user-1',
      email: 'paul@books.example',
      clientAddress: '198.51.100.9',
      surface: 'api',
    })
    await judge(officeOnly, withEmail, '203.0.113.7', (event) => heard.push(event))
    expect(heard).toHaveLength(1)
  })

  test('judges the role stored now, so a rule naming another role leaves the token alone', async () => {
    const member: OAuthSubjectRow = { role: 'member', twoFactorEnabled: false }
    expect((await judge(officeOnly, member, '198.51.100.9')).status).toBe(200)
  })

  test('holds an account that must still enrol with the canonical 404', async () => {
    const required = { twoFactor: { required: { enrolPage: '/security' } } }
    const unenrolled: OAuthSubjectRow = { role: 'member', twoFactorEnabled: null }
    expect((await judge(required, unenrolled, '203.0.113.7')).status).toBe(404)
    expect((await judge(required, admin, '203.0.113.7')).status).toBe(200)
  })
})

describe('withoutCredential', () => {
  test('keeps the method, the URL and every header but the credentials', () => {
    const request = new Request('https://app.example/mcp', {
      method: 'POST',
      headers: {
        authorization: 'Bearer t',
        'x-api-key': 'k',
        cookie: 'better-auth.session_token=s',
        accept: 'application/json',
      },
    })
    const stripped = withoutCredential(request)
    expect(stripped.method).toBe('POST')
    expect(stripped.url).toBe('https://app.example/mcp')
    expect([...stripped.headers.keys()]).toEqual(['accept'])
  })
})
