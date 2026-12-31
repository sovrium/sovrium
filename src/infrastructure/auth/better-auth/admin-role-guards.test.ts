/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { buildAuthHooks } from './auth-request-hooks'
import type {
  AuthHookPolicies,
  ImpersonationRecord,
  RoleChangeRecord,
} from '@/application/ports/contracts/auth-hook-policies'
import type { Auth } from '@/domain/models/app/auth'

const emailPasswordAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
} as unknown as Auth

/** A policy a test did not stub: it refuses to run, so an unexpected read is loud. */
const refuse = (name: string) => (): Promise<never> =>
  Promise.reject(new Error(`${name} must not be called`))

/** Every policy a test does not stub refuses to run. */
const policiesWith = (stubs: Partial<AuthHookPolicies>): AuthHookPolicies => {
  return {
    countActiveAdmins: refuse('countActiveAdmins'),
    readUserRole: refuse('readUserRole'),
    writeUserRole: refuse('writeUserRole'),
    recordRoleChange: refuse('recordRoleChange'),
    recordImpersonation: refuse('recordImpersonation'),
    isUserBanned: refuse('isUserBanned'),
    recordBan: refuse('recordBan'),
    recordUnban: refuse('recordUnban'),
    recordPasswordSet: refuse('recordPasswordSet'),
    recordSessionsReplaced: refuse('recordSessionsReplaced'),
    refuseAccountRemoval: refuse('refuseAccountRemoval'),
    eraseRowsElsewhere: refuse('eraseRowsElsewhere'),
    recordAccountDeletionRequest: refuse('recordAccountDeletionRequest'),
    recordGuestAccountUpgrade: refuse('recordGuestAccountUpgrade'),
    recordPhoneNumberConfirmed: refuse('recordPhoneNumberConfirmed'),
    endOAuthConnections: refuse('endOAuthConnections'),
    recordOAuthConsentAnswer: refuse('recordOAuthConsentAnswer'),
    recordOAuthRefreshRefused: refuse('recordOAuthRefreshRefused'),
    judgeKeyLimits: refuse('judgeKeyLimits'),
    keyLimitsStand: refuse('keyLimitsStand'),
    approvableOrganizations: refuse('approvableOrganizations'),
    judgeProgramApproval: refuse('judgeProgramApproval'),
    dispatchAuthEvent: refuse('dispatchAuthEvent'),
    ...stubs,
  }
}

/**
 * An in-memory `auth.user.role` column behind the hook's injected reads and
 * writes, plus recorders for what reaches the audit trail. The count follows
 * the real one: the holders of an admin-capable role.
 */
const makeStore = (roles: Readonly<Record<string, string>>) => {
  const column = new Map(Object.entries(roles))
  const roleChanges: RoleChangeRecord[] = []
  const impersonations: ImpersonationRecord[] = []
  const deps = policiesWith({
    readUserRole: (userId) => Promise.resolve(column.get(userId)),
    countActiveAdmins: (adminRoles) =>
      Promise.resolve([...column.values()].filter((role) => adminRoles.includes(role)).length),
    writeUserRole: (userId, role) => {
      column.set(userId, role)
      return Promise.resolve()
    },
    recordRoleChange: (input) => {
      roleChanges.push(input)
      return Promise.resolve()
    },
    recordImpersonation: (input) => {
      impersonations.push(input)
      return Promise.resolve()
    },
  })
  return { column, roleChanges, impersonations, deps }
}

/**
 * One request's hook context. `context` is the object Better Auth hands both
 * hooks of a dispatch; the admin middleware puts the caller's session on it.
 */
const requestFor = (path: string, body: unknown, callerId: string) => ({
  path,
  body,
  context: {
    session: { user: { id: callerId }, session: {} } as unknown,
    returned: undefined as unknown,
    // The account fields Better Auth resolves for the app, which `data` may name.
    tables: { user: { fields: { name: {}, role: {} } } },
  },
})

/** What Better Auth's handler does between the two hooks: write, and return. */
const landWrite = (
  column: Map<string, string>,
  request: ReturnType<typeof requestFor>,
  userId: string,
  role: string
) => {
  column.set(userId, role)
  request.context.returned = { user: { id: userId, role } }
}

describe('admin role guards — the rail after the write', () => {
  test('two demotions of the last two admins held at a barrier cannot both stand', async () => {
    const { column, roleChanges, deps } = makeStore({ owner: 'admin', deputy: 'admin' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    const demoteOwner = requestFor('/admin/set-role', { userId: 'owner', role: 'member' }, 'owner')
    const demoteDeputy = requestFor(
      '/admin/set-role',
      { userId: 'deputy', role: 'member' },
      'owner'
    )

    // Barrier: both pre-checks run before either write, so both read a count of
    // two and both pass; the recount after the write decides.
    await Promise.all([hooks.before(demoteOwner as any), hooks.before(demoteDeputy as any)])
    landWrite(column, demoteOwner, 'owner', 'member')
    landWrite(column, demoteDeputy, 'deputy', 'member')

    // Both recounts run after both writes: each finds no admin and undoes its own.
    const settled = await Promise.allSettled([
      hooks.after(demoteOwner as any),
      hooks.after(demoteDeputy as any),
    ])

    expect(settled.map((result) => result.status)).toEqual(['rejected', 'rejected'])
    for (const result of settled) {
      const reason = (result as PromiseRejectedResult).reason as APIError
      expect(reason).toBeInstanceOf(APIError)
      expect(reason.statusCode).toBe(409)
      expect(reason.message).toContain('Cannot remove the last remaining admin')
    }
    expect(column.get('owner')).toBe('admin')
    expect(column.get('deputy')).toBe('admin')
    expect(roleChanges).toEqual([])
  })

  test('when the recounts interleave, the first undoes itself and the second stands', async () => {
    const { column, roleChanges, deps } = makeStore({ owner: 'admin', deputy: 'admin' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    const demoteOwner = requestFor('/admin/set-role', { userId: 'owner', role: 'member' }, 'owner')
    const demoteDeputy = requestFor(
      '/admin/set-role',
      { userId: 'deputy', role: 'member' },
      'owner'
    )

    await Promise.all([hooks.before(demoteOwner as any), hooks.before(demoteDeputy as any)])
    landWrite(column, demoteOwner, 'owner', 'member')
    landWrite(column, demoteDeputy, 'deputy', 'member')

    await expect(hooks.after(demoteOwner as any)).rejects.toThrow(
      'Cannot remove the last remaining admin'
    )
    // The owner is back, so the deputy's recount finds one admin: it stands.
    await expect(hooks.after(demoteDeputy as any)).resolves.toBeUndefined()

    expect(column.get('owner')).toBe('admin')
    expect(column.get('deputy')).toBe('member')
    expect(roleChanges).toEqual([
      { actorId: 'owner', userId: 'deputy', previousRole: 'admin', role: 'member' },
    ])
  })

  test('the same race on update-user, where the role travels under data', async () => {
    const { column, deps } = makeStore({ owner: 'admin', deputy: 'admin' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    const first = requestFor(
      '/admin/update-user',
      { userId: 'owner', data: { role: 'viewer' } },
      'owner'
    )
    const second = requestFor(
      '/admin/update-user',
      { userId: 'deputy', data: { role: 'viewer' } },
      'owner'
    )

    await Promise.all([hooks.before(first as any), hooks.before(second as any)])
    landWrite(column, first, 'owner', 'viewer')
    landWrite(column, second, 'deputy', 'viewer')
    await Promise.allSettled([hooks.after(first as any), hooks.after(second as any)])

    expect([column.get('owner'), column.get('deputy')]).toContain('admin')
  })

  test('a demotion that leaves another admin stands and is recorded', async () => {
    const { column, roleChanges, deps } = makeStore({ owner: 'admin', deputy: 'admin' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    const request = requestFor('/admin/set-role', { userId: 'deputy', role: 'viewer' }, 'owner')

    await hooks.before(request as any)
    landWrite(column, request, 'deputy', 'viewer')
    await hooks.after(request as any)

    expect(column.get('deputy')).toBe('viewer')
    expect(roleChanges).toEqual([
      { actorId: 'owner', userId: 'deputy', previousRole: 'admin', role: 'viewer' },
    ])
  })
})

describe('admin role guards — what reaches the audit trail', () => {
  test('a role that did not change is not a role change', async () => {
    const { column, roleChanges, deps } = makeStore({ owner: 'admin', dana: 'viewer' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    const request = requestFor('/admin/set-role', { userId: 'dana', role: 'viewer' }, 'owner')

    await hooks.before(request as any)
    landWrite(column, request, 'dana', 'viewer')
    await hooks.after(request as any)

    expect(roleChanges).toEqual([])
  })

  test('a write Better Auth refused records nothing and restores nothing', async () => {
    const { roleChanges, deps } = makeStore({ owner: 'admin' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, {
      ...deps,
      countActiveAdmins: () => Promise.reject(new Error('a refused write must not be recounted')),
    })
    const request = requestFor('/admin/set-role', { userId: 'ghost', role: 'viewer' }, 'owner')

    await hooks.before(request as any)
    request.context.returned = new APIError('NOT_FOUND', { message: 'User not found' })
    await hooks.after(request as any)

    expect(roleChanges).toEqual([])
  })

  test('an update-user that leaves the role alone is not recorded', async () => {
    const { roleChanges, deps } = makeStore({ owner: 'admin', eli: 'member' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    const request = requestFor(
      '/admin/update-user',
      { userId: 'eli', data: { name: 'Eli Lead' } },
      'owner'
    )

    await hooks.before(request as any)
    request.context.returned = { id: 'eli' }
    await hooks.after(request as any)

    expect(roleChanges).toEqual([])
  })

  test('an impersonation that started is attributed to the admin', async () => {
    const { impersonations, deps } = makeStore({ owner: 'admin', kim: 'member' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    const request = requestFor('/admin/impersonate-user', { userId: 'kim' }, 'owner')
    request.context.returned = { session: {}, user: { id: 'kim' } }

    await hooks.after(request as any)

    expect(impersonations).toEqual([{ phase: 'started', adminId: 'owner', userId: 'kim' }])
  })

  test('an impersonation that stopped is attributed to the admin, not the account acted as', async () => {
    const { impersonations, deps } = makeStore({ owner: 'admin', kim: 'member' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    // The stop arrives on the impersonation session: it belongs to the member,
    // and names the admin in `impersonatedBy`.
    const request = {
      path: '/admin/stop-impersonating',
      body: {},
      context: {
        session: { user: { id: 'kim' }, session: { impersonatedBy: 'owner' } },
        returned: { session: {}, user: { id: 'owner' } } as unknown,
      },
    }

    await hooks.after(request as any)

    expect(impersonations).toEqual([{ phase: 'stopped', adminId: 'owner', userId: 'kim' }])
  })

  test('a stop with nothing to stop records nothing', async () => {
    const { impersonations, deps } = makeStore({ owner: 'admin' })
    const hooks = buildAuthHooks(undefined, emailPasswordAuth, deps)
    const request = requestFor('/admin/stop-impersonating', {}, 'owner')
    request.context.returned = new APIError('BAD_REQUEST', {
      message: 'You are not impersonating anyone',
    })

    await hooks.after(request as any)

    expect(impersonations).toEqual([])
  })
})
