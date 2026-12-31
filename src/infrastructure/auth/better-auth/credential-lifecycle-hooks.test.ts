/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyCredentialLifecycleAfterHooks,
  credentialLifecycleOf,
} from './credential-lifecycle-hooks'

/** The credential rules of an app without API keys, recording whose connections were ended. */
const recorder = () => {
  const ended: string[] = []
  const lifecycle = credentialLifecycleOf(undefined, undefined, {
    endOAuthConnections: ({ userId, cause, actorId }) => {
      ended.push(`${userId}:${cause}:${actorId ?? '-'}`)
      return Promise.resolve()
    },
  })
  return { ended, lifecycle }
}

/** A two-step request's after-hook context: the account before and after, and its sessions. */
const twoFactorRequest = (path: string, before: boolean | undefined, after: boolean) => {
  const deleted: string[][] = []
  const ctx = {
    path,
    context: {
      returned: { status: true },
      session: before === undefined ? null : { user: { id: 'basile', twoFactorEnabled: before } },
      newSession: { user: { id: 'basile', twoFactorEnabled: after }, session: { token: 'kept' } },
      internalAdapter: {
        listSessions: () => Promise.resolve([{ token: 'kept' }, { token: 'other' }]),
        deleteSessions: (tokens: string[]) => {
          deleted.push(tokens)
          return Promise.resolve()
        },
      },
    },
  } as any
  return { ctx, deleted }
}

describe('turning on two-step verification', () => {
  test('ends the other sessions and every OAuth client connection of the account', async () => {
    const { ended, lifecycle } = recorder()
    const { ctx, deleted } = twoFactorRequest('/two-factor/verify-totp', false, true)
    await applyCredentialLifecycleAfterHooks(ctx, lifecycle)
    expect(deleted).toEqual([['other']])
    expect(ended).toEqual(['basile:two_factor_enabled:basile'])
  })

  test('a second-step sign-in, which starts with no session, ends nothing', async () => {
    const { ended, lifecycle } = recorder()
    const { ctx, deleted } = twoFactorRequest('/two-factor/verify-totp', undefined, true)
    await applyCredentialLifecycleAfterHooks(ctx, lifecycle)
    expect(deleted).toEqual([])
    expect(ended).toEqual([])
  })

  test('an account already protected ends nothing', async () => {
    const { ended, lifecycle } = recorder()
    const { ctx } = twoFactorRequest('/two-factor/verify-totp', true, true)
    await applyCredentialLifecycleAfterHooks(ctx, lifecycle)
    expect(ended).toEqual([])
  })

  test('without the connection policy, the sessions still end and nothing else fails', async () => {
    const lifecycle = credentialLifecycleOf(undefined, undefined)
    const { ctx, deleted } = twoFactorRequest('/two-factor/enable', false, true)
    await applyCredentialLifecycleAfterHooks(ctx, lifecycle)
    expect(deleted).toEqual([['other']])
  })
})
