/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import {
  applyRealtimeGrantAfterHooks,
  applyRealtimeGrantBeforeHooks,
  closeEndedSessionConnections,
  type RealtimeGrantHookDeps,
} from './realtime-grant-hooks'

/** One request's hook context: the same `context` object reaches both hooks. */
const requestFor = (path: string, body: unknown, callerId = 'admin') => ({
  path,
  body,
  context: {
    session: { user: { id: callerId }, session: {} } as unknown,
    returned: { success: true } as unknown,
    adapter: {
      findOne: ({ model, where }: { model: string; where: { field: string; value: string }[] }) => {
        const value = where[0]?.value
        if (model === 'user' && value === 'nadia@shifts.example')
          return Promise.resolve({ id: 'nadia' })
        if (model === 'member' && value === 'member-theo')
          return Promise.resolve({ id: 'member-theo', userId: 'theo' })
        return Promise.resolve(null)
      },
      findMany: ({ model, where }: { model: string; where: { field: string; value: string }[] }) =>
        Promise.resolve(
          model === 'teamMember' && where[0]?.value === 'night-crew'
            ? [
                { teamId: 'night-crew', userId: 'lina' },
                { teamId: 'night-crew', userId: 'theo' },
              ]
            : []
        ),
    },
  },
})

const recorder = () => {
  const closed: string[] = []
  const deps: RealtimeGrantHookDeps = {
    closeUserConnections: (userId) => {
      closed.push(userId)
      return 1
    },
  }
  return { closed, deps }
}

describe('realtime grant hooks — a changed grant closes the account’s live connections', () => {
  test.each([
    '/admin/set-role',
    '/admin/update-user',
    '/admin/set-user-password',
    '/admin/ban-user',
    '/admin/remove-user',
    '/organization/add-team-member',
    '/organization/remove-team-member',
  ])('%s closes the connections of the account the body names', async (path) => {
    const { closed, deps } = recorder()
    await applyRealtimeGrantAfterHooks(requestFor(path, { userId: 'nadia' }) as any, deps)
    expect(closed).toEqual(['nadia'])
  })

  test.each(['/organization/leave'])('%s closes the caller’s own connections', async (path) => {
    const { closed, deps } = recorder()
    await applyRealtimeGrantAfterHooks(requestFor(path, {}, 'sami') as any, deps)
    expect(closed).toEqual(['sami'])
  })

  // A session end is followed per session by the session-delete hook; closing
  // every connection of the account here would churn its other devices.
  test.each([
    ['/sign-out', {}],
    ['/change-password', {}],
    ['/revoke-session', {}],
    ['/revoke-sessions', {}],
    ['/revoke-other-sessions', {}],
    ['/admin/revoke-user-session', { sessionToken: 'tok-nadia' }],
    ['/admin/revoke-user-sessions', { userId: 'nadia' }],
  ])('%s, which only ends sessions, closes no account-wide connection', async (path, body) => {
    const { closed, deps } = recorder()
    const request = requestFor(path, body, 'sami')
    await applyRealtimeGrantBeforeHooks(request as any)
    await applyRealtimeGrantAfterHooks(request as any, deps)
    expect(closed).toEqual([])
  })

  test.each([
    ['by email', 'nadia@shifts.example', 'nadia'],
    ['by membership id', 'member-theo', 'theo'],
  ])(
    'removing a member from the organisation (%s) closes that account’s connections',
    async (_how, memberIdOrEmail, userId) => {
      const { closed, deps } = recorder()
      const request = requestFor('/organization/remove-member', { memberIdOrEmail })
      await applyRealtimeGrantBeforeHooks(request as any)
      await applyRealtimeGrantAfterHooks(request as any, deps)
      expect(closed).toEqual([userId])
    }
  )

  test.each(['/organization/remove-team', '/organization/update-team'])(
    '%s closes the connections of every member the group had',
    async (path) => {
      const { closed, deps } = recorder()
      const request = requestFor(path, { teamId: 'night-crew', data: { name: 'overnight-crew' } })
      await applyRealtimeGrantBeforeHooks(request as any)
      await applyRealtimeGrantAfterHooks(request as any, deps)
      expect(closed.toSorted()).toEqual(['lina', 'theo'])
    }
  )

  test('a refused group change closes nothing, though its members were read', async () => {
    const { closed, deps } = recorder()
    const request = requestFor('/organization/remove-team', { teamId: 'night-crew' })
    await applyRealtimeGrantBeforeHooks(request as any)
    request.context.returned = new APIError('FORBIDDEN', { message: 'Not allowed' })
    await applyRealtimeGrantAfterHooks(request as any, deps)
    expect(closed).toEqual([])
  })

  test('a refused request closes nothing', async () => {
    const { closed, deps } = recorder()
    const request = requestFor('/admin/set-role', { userId: 'nadia' })
    request.context.returned = new APIError('BAD_REQUEST', { message: 'Unknown role' })
    await applyRealtimeGrantAfterHooks(request as any, deps)
    expect(closed).toEqual([])
  })

  test('a deletion request closes nothing: it only mails the confirmation link', async () => {
    const { closed, deps } = recorder()
    await applyRealtimeGrantAfterHooks(requestFor('/delete-user', {}, 'sami') as any, deps)
    expect(closed).toEqual([])
  })

  test('an endpoint that changes no grant closes nothing', async () => {
    const { closed, deps } = recorder()
    await applyRealtimeGrantAfterHooks(
      requestFor('/admin/unban-user', { userId: 'nadia' }) as any,
      deps
    )
    await applyRealtimeGrantAfterHooks(requestFor('/sign-in/email', {}) as any, deps)
    expect(closed).toEqual([])
  })
})

describe('realtime session hook — a deleted session closes the connections opened with it', () => {
  test('closes the deleted session’s connections by its id', async () => {
    const closed: string[] = []
    await closeEndedSessionConnections(
      { id: 'session-laptop', userId: 'nadia' },
      {
        closeSessionConnections: (sessionId) => {
          closed.push(sessionId)
          return 1
        },
      }
    )
    expect(closed).toEqual(['session-laptop'])
  })

  test('ignores a row without an id', async () => {
    const closed: string[] = []
    await closeEndedSessionConnections(null, {
      closeSessionConnections: (sessionId) => {
        closed.push(sessionId)
        return 0
      },
    })
    expect(closed).toEqual([])
  })
})
