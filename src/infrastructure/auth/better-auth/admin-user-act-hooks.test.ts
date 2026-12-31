/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, spyOn, test } from 'bun:test'
import {
  applyAdminUserActAfterHooks,
  applyAdminUserActBeforeHooks,
  unbanAuthorizationOf,
} from './admin-user-act-hooks'
import type { AdminUserActPolicies } from './admin-user-act-hooks'
import type { AccountActRecord, BanRecord } from '@/application/ports/contracts/auth-hook-policies'

/** Recorders for what reaches the audit trail, over an in-memory ban column. */
const makeStore = (
  banned: Readonly<Record<string, boolean>>,
  ending: 'works' | 'fails' = 'works',
  reading: 'works' | 'fails' = 'works'
) => {
  const column = new Map(Object.entries(banned))
  const ended: string[] = []
  const endings: string[] = []
  const bans: BanRecord[] = []
  const unbans: AccountActRecord[] = []
  const passwordSets: AccountActRecord[] = []
  const deps: AdminUserActPolicies = {
    isUserBanned: (userId) =>
      reading === 'fails'
        ? Promise.reject(new Error('the database is unreachable'))
        : Promise.resolve(column.get(userId)),
    recordBan: (input) => {
      bans.push(input)
      return Promise.resolve()
    },
    recordUnban: (input) => {
      unbans.push(input)
      return Promise.resolve()
    },
    recordPasswordSet: (input) => {
      passwordSets.push(input)
      return Promise.resolve()
    },
    endOAuthConnections: ({ userId, cause, actorId }) => {
      if (ending === 'fails') return Promise.reject(new Error('the database is unreachable'))
      ended.push(userId)
      endings.push(`${cause}:${actorId ?? '-'}`)
      return Promise.resolve()
    },
  }
  return { column, ended, endings, bans, unbans, passwordSets, deps }
}

/**
 * One request's hook context: the same `context` object reaches both hooks.
 * `revokedSessionsOf` lists the accounts whose sessions the hook ended.
 */
/** The unban endpoint's test of its caller: an administrator, or a caller it refuses. */
const administrator = () => Promise.resolve<string | undefined>('admin-1')
const refusedCaller = () => Promise.resolve<string | undefined>(undefined)

const requestFor = (path: string, body: unknown, callerId: string) => {
  const revokedSessionsOf: string[] = []
  return {
    path,
    body,
    revokedSessionsOf,
    context: {
      session: { user: { id: callerId }, session: {} } as unknown,
      returned: undefined as unknown,
      internalAdapter: {
        deleteUserSessions: (userId: string) => {
          revokedSessionsOf.push(userId)
          return Promise.resolve()
        },
      },
    },
  }
}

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

describe('admin user-act hooks — bans', () => {
  test('a ban that stood is recorded with its end, and never with its reason', async () => {
    const { bans, deps } = makeStore({ target: false })
    const request = requestFor(
      '/admin/ban-user',
      { userId: 'target', banReason: 'Spam links', banExpiresIn: 60 },
      'admin'
    )
    await applyAdminUserActBeforeHooks(request as any, deps, administrator)
    request.context.returned = {
      user: { id: 'target', banned: true, banExpires: new Date('2026-10-07T10:00:00.000Z') },
    }
    await applyAdminUserActAfterHooks(request as any, deps)

    expect(bans).toEqual([
      { adminId: 'admin', userId: 'target', expiresAt: '2026-10-07T10:00:00.000Z' },
    ])
    expect(JSON.stringify(bans)).not.toContain('Spam links')
  })

  test('a ban without an end is recorded with a null end', async () => {
    const { bans, deps } = makeStore({ target: false })
    const request = requestFor('/admin/ban-user', { userId: 'target' }, 'admin')
    request.context.returned = { user: { id: 'target', banned: true, banExpires: null } }
    await applyAdminUserActAfterHooks(request as any, deps)

    expect(bans).toEqual([{ adminId: 'admin', userId: 'target', expiresAt: null }])
  })

  test('a refused ban records nothing', async () => {
    const { bans, deps } = makeStore({ admin: false })
    const request = requestFor('/admin/ban-user', { userId: 'admin' }, 'admin')
    request.context.returned = new APIError('BAD_REQUEST', { message: 'You cannot ban yourself' })
    await applyAdminUserActAfterHooks(request as any, deps)

    expect(bans).toEqual([])
  })
})

describe('admin user-act hooks — lifted bans', () => {
  test('lifting a ban that existed is recorded', async () => {
    const { column, unbans, deps } = makeStore({ target: true })
    const request = requestFor('/admin/unban-user', { userId: 'target' }, 'admin')
    await applyAdminUserActBeforeHooks(request as any, deps, administrator)
    column.set('target', false)
    request.context.returned = { user: { id: 'target', banned: false } }
    await applyAdminUserActAfterHooks(request as any, deps)

    expect(unbans).toEqual([{ adminId: 'admin', userId: 'target' }])
  })

  test('lifting a ban nobody had records nothing', async () => {
    const { unbans, deps } = makeStore({ bystander: false })
    const request = requestFor('/admin/unban-user', { userId: 'bystander' }, 'admin')
    await applyAdminUserActBeforeHooks(request as any, deps, administrator)
    request.context.returned = { user: { id: 'bystander', banned: false } }
    await applyAdminUserActAfterHooks(request as any, deps)

    expect(unbans).toEqual([])
  })

  test('an account that does not exist records nothing', async () => {
    const { unbans, deps } = makeStore({})
    const request = requestFor('/admin/unban-user', { userId: 'target' }, 'admin')
    await applyAdminUserActBeforeHooks(request as any, deps, administrator)
    request.context.returned = { user: { id: 'target', banned: false } }
    await applyAdminUserActAfterHooks(request as any, deps)

    expect(unbans).toEqual([])
  })

  test("one request's ban state never reaches another request", async () => {
    const { unbans, deps } = makeStore({ target: true, bystander: false })
    const banned = requestFor('/admin/unban-user', { userId: 'target' }, 'admin')
    const notBanned = requestFor('/admin/unban-user', { userId: 'bystander' }, 'admin')
    await Promise.all([
      applyAdminUserActBeforeHooks(banned as any, deps, administrator),
      applyAdminUserActBeforeHooks(notBanned as any, deps, administrator),
    ])
    notBanned.context.returned = { user: { id: 'bystander', banned: false } }
    await applyAdminUserActAfterHooks(notBanned as any, deps)

    expect(unbans).toEqual([])
  })
})

describe('admin user-act hooks — connections ended by a lifted ban', () => {
  test('for a banned account, the connections end before the ban is lifted', async () => {
    const { column, ended, endings, unbans, deps } = makeStore({ target: true })
    const request = requestFor('/admin/unban-user', { userId: 'target' }, 'admin')
    await applyAdminUserActBeforeHooks(request as any, deps, administrator)
    // Ended while the ban still stood, recorded as the administrator's unban
    expect(ended).toEqual(['target'])
    expect(endings).toEqual(['unban:admin-1'])
    expect(column.get('target')).toBe(true)
    column.set('target', false)
    request.context.returned = { user: { id: 'target', banned: false } }
    await applyAdminUserActAfterHooks(request as any, deps)
    expect(unbans).toEqual([{ adminId: 'admin', userId: 'target' }])
  })

  test('a failing ending refuses the unban: the ban stays and no unban is recorded', async () => {
    const { column, unbans, deps } = makeStore({ target: true }, 'fails')
    const request = requestFor('/admin/unban-user', { userId: 'target' }, 'admin')
    let refusal: unknown
    const logged = await loggedWhile(async () => {
      refusal = await applyAdminUserActBeforeHooks(request as any, deps, administrator).then(
        () => undefined,
        (error: unknown) => error
      )
    })
    expect(refusal).toBeInstanceOf(APIError)
    expect(column.get('target')).toBe(true)
    expect(unbans).toEqual([])
    expect(logged).toContain('the database is unreachable')
  })

  test('for an account that is not banned, no ending is asked for', async () => {
    const { ended, deps } = makeStore({ bystander: false }, 'fails')
    const request = requestFor('/admin/unban-user', { userId: 'bystander' }, 'admin')
    await applyAdminUserActBeforeHooks(request as any, deps, administrator)
    expect(ended).toEqual([])
  })

  test('a caller the endpoint does not authorize to unban causes no ending', async () => {
    const { ended, deps } = makeStore({ target: true })
    const request = requestFor('/admin/unban-user', { userId: 'target' }, 'member')
    await applyAdminUserActBeforeHooks(request as any, deps, refusedCaller)
    expect(ended).toEqual([])
  })
})

describe('admin user-act hooks — a ban state that cannot be read', () => {
  test('refuses an authorized unban as a failed ending does, ending and recording nothing', async () => {
    const { column, ended, unbans, deps } = makeStore({ target: true }, 'works', 'fails')
    const request = requestFor('/admin/unban-user', { userId: 'target' }, 'admin')
    const refusal = await applyAdminUserActBeforeHooks(request as any, deps, administrator).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(refusal).toBeInstanceOf(APIError)
    expect((refusal as APIError).status).toBe('INTERNAL_SERVER_ERROR')
    expect((refusal as APIError).message).toBe('The ban could not be lifted. Try again.')
    expect(ended).toEqual([])
    // The endpoint's write never ran: the ban stands, and a retry reads it again
    expect(column.get('target')).toBe(true)
    request.context.returned = { user: { id: 'target', banned: false } }
    await applyAdminUserActAfterHooks(request as any, deps)
    expect(unbans).toEqual([])
  })

  test("leaves an unauthorized unban to the endpoint's own refusal, ending nothing", async () => {
    const { ended, deps } = makeStore({ target: true }, 'works', 'fails')
    const request = requestFor('/admin/unban-user', { userId: 'target' }, 'member')
    await applyAdminUserActBeforeHooks(request as any, deps, refusedCaller)
    expect(ended).toEqual([])
  })

  test('an account that does not exist is still left to the endpoint, ending nothing', async () => {
    const { ended, deps } = makeStore({})
    const request = requestFor('/admin/unban-user', { userId: 'nobody' }, 'admin')
    await applyAdminUserActBeforeHooks(request as any, deps, administrator)
    expect(ended).toEqual([])
  })
})

describe('admin user-act hooks — the unban caller test', () => {
  const app = { auth: { strategies: [{ type: 'emailAndPassword' }] } } as any

  test('reads the session as the endpoint does, with the cookie cache off', async () => {
    const reads: unknown[] = []
    const mayUnban = unbanAuthorizationOf(app, (_ctx, options) => {
      reads.push(options)
      return Promise.resolve({ user: { id: 'admin-1', role: 'admin' } })
    })
    expect(await mayUnban({} as any)).toBe('admin-1')
    expect(reads).toEqual([{ disableRefresh: true, disableCookieCache: true }])
  })

  test('a caller without an admin-equivalent role, or without a session, may not unban', async () => {
    expect(
      await unbanAuthorizationOf(app, () =>
        Promise.resolve({ user: { id: 'member-1', role: 'member' } })
      )({} as any)
    ).toBeUndefined()
    expect(
      await unbanAuthorizationOf(app, () => Promise.reject(new Error('no session')))({} as any)
    ).toBeUndefined()
  })
})

describe('admin user-act hooks — admin-set passwords', () => {
  test('a password set that stood is recorded, and a refused one is not', async () => {
    const { passwordSets, deps } = makeStore({})
    const refused = requestFor(
      '/admin/set-user-password',
      { userId: 'target', newPassword: 'short' },
      'admin'
    )
    refused.context.returned = new APIError('BAD_REQUEST', { message: 'Password too short' })
    await applyAdminUserActAfterHooks(refused as any, deps)
    expect(passwordSets).toEqual([])

    const accepted = requestFor(
      '/admin/set-user-password',
      { userId: 'target', newPassword: 'Tempor4ry-Reset-2026!' },
      'admin'
    )
    accepted.context.returned = { status: true }
    await applyAdminUserActAfterHooks(accepted as any, deps)

    expect(passwordSets).toEqual([{ adminId: 'admin', userId: 'target' }])
    expect(JSON.stringify(passwordSets)).not.toContain('Tempor4ry')
  })

  test('a refused password set ends no session, and one that stood ends them all', async () => {
    const { deps } = makeStore({})
    const refused = requestFor('/admin/set-user-password', { userId: 'target' }, 'admin')
    refused.context.returned = new APIError('BAD_REQUEST', { message: 'Password too short' })
    await applyAdminUserActAfterHooks(refused as any, deps)
    expect(refused.revokedSessionsOf).toEqual([])

    const accepted = requestFor('/admin/set-user-password', { userId: 'target' }, 'admin')
    accepted.context.returned = { status: true }
    await applyAdminUserActAfterHooks(accepted as any, deps)
    expect(accepted.revokedSessionsOf).toEqual(['target'])
  })

  test('a password set that stood ends the sessions even with no readable admin', async () => {
    const { passwordSets, deps } = makeStore({})
    const request = requestFor('/admin/set-user-password', { userId: 'target' }, '')
    request.context.returned = { status: true }
    await applyAdminUserActAfterHooks(request as any, deps)

    expect(request.revokedSessionsOf).toEqual(['target'])
    expect(passwordSets).toEqual([])
  })

  test('other paths record nothing', async () => {
    const { bans, unbans, passwordSets, deps } = makeStore({ target: true })
    const request = requestFor('/admin/set-role', { userId: 'target', role: 'member' }, 'admin')
    request.context.returned = { user: { id: 'target' } }
    await applyAdminUserActAfterHooks(request as any, deps)

    expect([...bans, ...unbans, ...passwordSets]).toEqual([])
    expect(request.revokedSessionsOf).toEqual([])
  })
})
