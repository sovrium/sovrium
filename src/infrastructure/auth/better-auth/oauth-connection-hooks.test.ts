/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, spyOn, test } from 'bun:test'
import { applyAdminUserActAfterHooks } from './admin-user-act-hooks'
import {
  applyOAuthConnectionAfterHooks,
  endingOAuthConnectionsOnReset,
  type OAuthConnectionPolicies,
} from './oauth-connection-hooks'

/** A policy recording whose connections were ended, why and by whom, and the consent answers. */
const recorder = () => {
  const ended: string[] = []
  const endings: string[] = []
  const answers: unknown[] = []
  const policies: OAuthConnectionPolicies = {
    endOAuthConnections: ({ userId, cause, actorId }) => {
      ended.push(userId)
      endings.push(`${cause}:${actorId ?? '-'}`)
      return Promise.resolve()
    },
    recordOAuthConsentAnswer: (input) => {
      answers.push(input)
      return Promise.resolve()
    },
  }
  return { ended, endings, answers, policies }
}

/** The policies with only `endOAuthConnections` failing. */
const failingWith = (message: string): OAuthConnectionPolicies => ({
  endOAuthConnections: () => Promise.reject(new Error(message)),
  recordOAuthConsentAnswer: () => Promise.resolve(),
})

/** One request's after-hook context, as the sign-in library hands it. */
const requestFor = (path: string, body: unknown, returned: unknown, callerId = 'caller') =>
  ({
    path,
    body,
    context: { session: { user: { id: callerId }, session: {} }, returned },
  }) as any

/** Every line written to the process streams while `run` runs (where the logger writes). */
const loggedWhile = async (run: () => Promise<void>): Promise<string> => {
  const written: string[] = []
  const capture = (chunk: unknown): boolean => {
    written.push(String(chunk))
    return true
  }
  const stderr = spyOn(process.stderr, 'write').mockImplementation(capture)
  const stdout = spyOn(process.stdout, 'write').mockImplementation(capture)
  try {
    await run()
  } finally {
    stderr.mockRestore()
    stdout.mockRestore()
  }
  return written.join('')
}

describe('the account acts that end OAuth client connections', () => {
  test('a ban that stood ends the banned account’s connections, as the administrator’s ban', async () => {
    const { ended, endings, policies } = recorder()
    await applyOAuthConnectionAfterHooks(
      requestFor('/admin/ban-user', { userId: 'target' }, { user: { id: 'target' } }, 'admin'),
      policies
    )
    expect(ended).toEqual(['target'])
    expect(endings).toEqual(['ban:admin'])
  })

  test('a refused ban ends nothing', async () => {
    const { ended, policies } = recorder()
    const refusal = new APIError('BAD_REQUEST', { message: 'You cannot ban yourself' })
    await applyOAuthConnectionAfterHooks(
      requestFor('/admin/ban-user', { userId: 'admin' }, refusal, 'admin'),
      policies
    )
    expect(ended).toEqual([])
  })

  test('a lifted ban ends nothing after the fact: the ending runs before the unban', async () => {
    const { ended, policies } = recorder()
    await applyOAuthConnectionAfterHooks(
      requestFor('/admin/unban-user', { userId: 'target' }, { user: { id: 'target' } }, 'admin'),
      policies
    )
    expect(ended).toEqual([])
  })

  test('a ban that stood is answered as one when its ending fails: the cause is logged and the ban recorded', async () => {
    const bans: unknown[] = []
    const failing = {
      ...failingWith('the database is unreachable'),
      isUserBanned: () => Promise.resolve(false),
      recordBan: (input: unknown) => {
        bans.push(input)
        return Promise.resolve()
      },
      recordUnban: () => Promise.resolve(),
      recordPasswordSet: () => Promise.resolve(),
    }
    const request = requestFor(
      '/admin/ban-user',
      { userId: 'target' },
      { user: { id: 'target', banned: true, banExpires: null } },
      'admin'
    )
    const logged = await loggedWhile(async () => {
      // The two after hooks in the order the instance runs them
      await applyAdminUserActAfterHooks(request, failing)
      await expect(applyOAuthConnectionAfterHooks(request, failing)).resolves.toBeUndefined()
    })
    expect(bans).toEqual([{ adminId: 'admin', userId: 'target', expiresAt: null }])
    expect(logged).toContain('could not be ended')
    expect(logged).toContain('the database is unreachable')
  })

  test('an administrator’s password set whose ending fails still fails the request', async () => {
    const failing = failingWith('database down')
    await expect(
      applyOAuthConnectionAfterHooks(
        requestFor('/admin/set-user-password', { userId: 'target' }, { status: true }, 'admin'),
        failing
      )
    ).rejects.toThrow('database down')
  })

  test('an administrator setting the password ends the target’s connections', async () => {
    const { ended, endings, policies } = recorder()
    await applyOAuthConnectionAfterHooks(
      requestFor('/admin/set-user-password', { userId: 'target' }, { status: true }, 'admin'),
      policies
    )
    expect(ended).toEqual(['target'])
    expect(endings).toEqual(['password_set:admin'])
  })

  test('a password change signing out the other devices ends the person’s connections', async () => {
    const { ended, endings, policies } = recorder()
    await applyOAuthConnectionAfterHooks(
      requestFor('/change-password', { revokeOtherSessions: true }, { token: 't' }, 'person'),
      policies
    )
    expect(ended).toEqual(['person'])
    expect(endings).toEqual(['password_change:person'])
  })

  test('a plain password change keeps the person’s connections', async () => {
    const { ended, policies } = recorder()
    await applyOAuthConnectionAfterHooks(
      requestFor('/change-password', { revokeOtherSessions: false }, { token: null }, 'person'),
      policies
    )
    await applyOAuthConnectionAfterHooks(
      requestFor('/change-password', {}, { token: null }, 'person'),
      policies
    )
    expect(ended).toEqual([])
  })

  test('signing out of the other devices ends the person’s connections, as her own act', async () => {
    const { ended, endings, policies } = recorder()
    await applyOAuthConnectionAfterHooks(
      requestFor('/revoke-other-sessions', {}, { status: true }, 'person'),
      policies
    )
    expect(ended).toEqual(['person'])
    expect(endings).toEqual(['disconnected:person'])
  })

  test('a refused sign-out of the other devices ends nothing', async () => {
    const { ended, policies } = recorder()
    const refusal = new APIError('UNAUTHORIZED', { message: 'No session' })
    await applyOAuthConnectionAfterHooks(
      requestFor('/revoke-other-sessions', {}, refusal, 'person'),
      policies
    )
    expect(ended).toEqual([])
  })

  test('a refused password change ends nothing', async () => {
    const { ended, policies } = recorder()
    const refusal = new APIError('BAD_REQUEST', { message: 'Invalid password' })
    await applyOAuthConnectionAfterHooks(
      requestFor('/change-password', { revokeOtherSessions: true }, refusal, 'person'),
      policies
    )
    expect(ended).toEqual([])
  })

  test('a password reset ends the account’s connections before the next step runs', async () => {
    const { ended, policies } = recorder()
    const order: string[] = []
    const onReset = endingOAuthConnectionsOnReset(policies, () => {
      order.push(`next after ${ended.join(',')}`)
      return Promise.resolve()
    })
    await onReset({ user: { id: 'reset-account' } })
    expect(ended).toEqual(['reset-account'])
    expect(order).toEqual(['next after reset-account'])
  })

  test('a password reset is recorded as the account’s own act', async () => {
    const { endings, policies } = recorder()
    await endingOAuthConnectionsOnReset(policies, () => Promise.resolve())({
      user: { id: 'reset-account' },
    })
    expect(endings).toEqual(['password_reset:reset-account'])
  })

  test('a failure to end the connections fails the reset rather than leaving them standing', async () => {
    const failing = failingWith('database down')
    const onReset = endingOAuthConnectionsOnReset(failing, () => Promise.resolve())
    await expect(onReset({ user: { id: 'reset-account' } })).rejects.toThrow('database down')
  })
})

describe('the consent screen answers on the audit trail', () => {
  const signedQuery = 'response_type=code&client_id=client-abc&redirect_uri=x&sig=s'
  const consent = (accept: boolean, url: string, returned?: unknown) =>
    requestFor(
      '/oauth2/consent',
      { accept, oauth_query: signedQuery },
      returned ?? { redirect: true, url },
      'person'
    )

  test('allowing a client records nothing here: the consent door records it with its access', async () => {
    const { answers, ended, policies } = recorder()
    await applyOAuthConnectionAfterHooks(
      consent(true, 'http://localhost:33418/cb?code=abc&state=s'),
      policies
    )
    expect(answers).toEqual([])
    expect(ended).toEqual([])
  })

  test('refusing a client records the person refusing it', async () => {
    const { answers, policies } = recorder()
    await applyOAuthConnectionAfterHooks(
      consent(false, 'http://localhost:33418/cb?error=access_denied&state=s'),
      policies
    )
    expect(answers).toEqual([{ userId: 'person', clientId: 'client-abc', allowed: false }])
  })

  test('an answer read from a Response is recorded the same way', async () => {
    const { answers, policies } = recorder()
    const response = Response.json({
      redirect: true,
      url: 'http://localhost/cb?error=access_denied',
    })
    await applyOAuthConnectionAfterHooks(consent(false, '', response), policies)
    expect(answers).toEqual([{ userId: 'person', clientId: 'client-abc', allowed: false }])
  })

  test('a refused request, or an answer sending her to sign in again, records nothing', async () => {
    const { answers, policies } = recorder()
    const refusal = new APIError('BAD_REQUEST', { message: 'missing oauth query' })
    await applyOAuthConnectionAfterHooks(consent(true, '', refusal), policies)
    await applyOAuthConnectionAfterHooks(consent(true, 'http://localhost/login?sig=s'), policies)
    await applyOAuthConnectionAfterHooks(
      requestFor('/oauth2/consent', { accept: true }, { url: 'http://localhost/cb?code=a' }),
      policies
    )
    expect(answers).toEqual([])
  })
})
