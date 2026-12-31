/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyOrganizationAdminGuard,
  ORGANIZATION_ACCOUNT_READ_PATHS,
  ORGANIZATION_MUTATION_PATHS,
  ORGANIZATION_NAMED_ACCOUNT_READ_PATHS,
  readsOtherAccounts,
  settleOrganizationRole,
} from './organization-admin-guard'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** A request as the guard reads it: its path, query, body, answer and the account store. */
const requestFor = (input: {
  readonly path: string
  readonly query?: Readonly<Record<string, unknown>>
  readonly body?: unknown
  readonly returned?: unknown
  readonly storedRole?: string
  readonly session?: unknown
}) =>
  ({
    path: input.path,
    query: input.query,
    body: input.body,
    context: {
      session: input.session,
      returned: input.returned,
      internalAdapter: {
        findUserById: () =>
          Promise.resolve(input.storedRole === undefined ? null : { role: input.storedRole }),
      },
    },
  }) as any

/** A client recording every membership it lowered. */
const loweringClient = () => {
  const lowered: unknown[] = []
  const client = {
    update: () => ({
      set: (values: unknown) => ({
        where: () => ({
          returning: () => {
            lowered.push(values)
            return Promise.resolve([{ id: 'm' }])
          },
        }),
      }),
    }),
  } as unknown as PortableDb
  return { lowered, client }
}

/** A client in which the caller already owns the organisation: any write to it throws. */
const ownerClient = {
  select: () => ({
    from: () => ({
      where: () => ({ limit: () => Promise.resolve([{ id: 'm', role: 'owner' }]) }),
    }),
  }),
} as unknown as PortableDb

/** The status the guard answers `path` with, or `undefined` when it lets the request through. */
const refusalOf = (input: {
  readonly path: string
  readonly query?: Readonly<Record<string, unknown>>
  readonly app: { readonly auth?: object }
  readonly storedRole: string
  readonly signInMethod?: string | null
}): Promise<unknown> =>
  applyOrganizationAdminGuard(
    requestFor({
      path: input.path,
      query: input.query,
      storedRole: input.storedRole,
      session: { user: { id: 'adele' }, session: { signInMethod: input.signInMethod ?? null } },
    }),
    input.app,
    ownerClient
  ).then(
    () => undefined,
    (refusal: { readonly statusCode?: unknown }) => refusal.statusCode
  )

describe('applyOrganizationAdminGuard', () => {
  const guarded = { auth: { passkeys: { requireForAdmin: true } } }
  const administratorDoors = [...ORGANIZATION_MUTATION_PATHS, ...ORGANIZATION_ACCOUNT_READ_PATHS]

  test('where administrators need a passkey, a password session changes nothing and reads no other account', async () => {
    for (const path of administratorDoors) {
      expect(await refusalOf({ path, app: guarded, storedRole: 'admin' })).toBe(404)
    }
  })

  test('the same administrator signed in with her passkey, or by the desktop app, is let through', async () => {
    for (const path of administratorDoors) {
      for (const signInMethod of ['passkey', 'desktop']) {
        expect(
          await refusalOf({ path, app: guarded, storedRole: 'admin', signInMethod })
        ).toBeUndefined()
      }
    }
  })

  test('without the requirement a password session of an administrator is let through', async () => {
    for (const path of administratorDoors) {
      expect(await refusalOf({ path, app: { auth: {} }, storedRole: 'admin' })).toBeUndefined()
    }
  })

  test('a passkey opens nothing to an account that is not an administrator', async () => {
    for (const path of administratorDoors) {
      expect(
        await refusalOf({ path, app: guarded, storedRole: 'member', signInMethod: 'passkey' })
      ).toBe(404)
    }
  })

  test('the groups and her own standing stay readable to a held administrator', async () => {
    for (const path of ['/organization/list-teams', ...ORGANIZATION_NAMED_ACCOUNT_READ_PATHS]) {
      expect(await refusalOf({ path, app: guarded, storedRole: 'admin' })).toBeUndefined()
    }
  })

  test('another account’s role and groups are read by an administrator, with her passkey where it is required', async () => {
    const query = { userId: 'hugo' }
    for (const path of ORGANIZATION_NAMED_ACCOUNT_READ_PATHS) {
      expect(await refusalOf({ path, query, app: { auth: {} }, storedRole: 'member' })).toBe(404)
      expect(await refusalOf({ path, query, app: guarded, storedRole: 'admin' })).toBe(404)
      expect(
        await refusalOf({ path, query, app: { auth: {} }, storedRole: 'admin' })
      ).toBeUndefined()
      expect(
        await refusalOf({
          path,
          query,
          app: guarded,
          storedRole: 'admin',
          signInMethod: 'passkey',
        })
      ).toBeUndefined()
    }
  })
})

describe('readsOtherAccounts', () => {
  test('the member list, the full organisation and the invitations', () => {
    ORGANIZATION_ACCOUNT_READ_PATHS.forEach((path) =>
      expect(readsOtherAccounts(requestFor({ path }), 'lea')).toBe(true)
    )
  })

  test("another account's role and groups, but never the caller's own", () => {
    for (const path of ORGANIZATION_NAMED_ACCOUNT_READ_PATHS) {
      expect(readsOtherAccounts(requestFor({ path, query: { userId: 'hugo' } }), 'lea')).toBe(true)
      expect(readsOtherAccounts(requestFor({ path, query: { userId: 'lea' } }), 'lea')).toBe(false)
      expect(readsOtherAccounts(requestFor({ path, query: { userId: '' } }), 'lea')).toBe(false)
      expect(readsOtherAccounts(requestFor({ path }), 'lea')).toBe(false)
    }
  })

  test('the caller’s own standing and the groups stay readable', () => {
    for (const path of [
      '/organization/get-active-member',
      '/organization/list-user-invitations',
      '/organization/list-teams',
      '/organization/list-team-members',
      '/organization/get-organization',
    ]) {
      expect(readsOtherAccounts(requestFor({ path }), 'lea')).toBe(false)
    }
  })
})

describe('settleOrganizationRole', () => {
  const app = { auth: {} }

  test('a demotion that stood makes the account a plain member', async () => {
    const { lowered, client } = loweringClient()
    await settleOrganizationRole(
      requestFor({
        path: '/admin/set-role',
        body: { userId: 'camille', role: 'member' },
        returned: { user: {} },
        storedRole: 'member',
      }),
      app,
      client
    )
    expect(lowered).toEqual([{ role: 'member' }])
  })

  test('an account still an administrator keeps her ownership', async () => {
    const { lowered, client } = loweringClient()
    await settleOrganizationRole(
      requestFor({
        path: '/admin/set-role',
        body: { userId: 'camille', role: 'admin' },
        returned: { user: {} },
        storedRole: 'admin',
      }),
      app,
      client
    )
    expect(lowered).toEqual([])
  })

  test('a refused role change, or any other route, lowers nothing', async () => {
    const { lowered, client } = loweringClient()
    await settleOrganizationRole(
      requestFor({
        path: '/admin/set-role',
        body: { userId: 'camille', role: 'member' },
        returned: new Response(null, { status: 409 }),
        storedRole: 'member',
      }),
      app,
      client
    )
    await settleOrganizationRole(
      requestFor({ path: '/admin/ban-user', body: { userId: 'camille' }, storedRole: 'member' }),
      app,
      client
    )
    expect(lowered).toEqual([])
  })
})
