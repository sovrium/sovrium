/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { buildSyntheticSession } from '@/application/use-cases/automations/build-guest-session'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { authorizeCallerWrites, type CallerWriteRequest } from './caller-write-authority'
import type { App } from '@/domain/models/app'

interface Account {
  readonly role: string
  /** `user_access` record ids per scope table. */
  readonly assignments?: Readonly<Record<string, readonly string[]>>
  readonly accessRoles?: readonly string[]
  /** The record ids one role is granted on, where her grants hold several roles. */
  readonly granted?: Readonly<Record<string, readonly string[]>>
}

const accounts: Readonly<Record<string, Account>> = {
  camille: { role: 'admin' },
  hugo: {
    role: 'member',
    assignments: { quotes: ['q1'] },
    accessRoles: ['accounting-read'],
  },
  nadia: {
    role: 'member',
    accessRoles: ['client', 'reviewer'],
    granted: { client: ['q1'], reviewer: ['q2'] },
  },
}

/** Two stored quotes; `q404` is held by no record. */
const quotes: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  q1: { id: 'q1', reference: 'DV-2026-0142' },
  q2: { id: 'q2', reference: 'DV-2026-0072' },
}

/** The roles whose granted records were read, in order. */
const grantReads: string[] = []

/** The ports the gate reads, over in-memory accounts and quotes. */
const layer = Layer.mergeAll(
  Layer.succeed(AuthRepository, {
    isActiveUser: (userId: string) => Effect.succeed(accounts[userId] !== undefined),
    getUserRole: (userId: string) => Effect.succeed(accounts[userId]?.role),
    getUserGroups: () => Effect.succeed([]),
    findUserEmailById: () => Effect.void,
  } as unknown as AuthRepository['Service']),
  Layer.succeed(DataSourceRepository, {
    fetchUserAssignments: (userId: string, tableSlug: string, role?: string) =>
      Effect.sync(() => {
        const account = accounts[userId]
        const byRole = account?.granted
        if (role !== undefined && byRole !== undefined) {
          grantReads.push(role)
          return byRole[role] ?? []
        }
        return account?.assignments?.[tableSlug] ?? []
      }),
    fetchUserAccessRoles: (userId: string) => Effect.succeed(accounts[userId]?.accessRoles ?? []),
  } as unknown as DataSourceRepository['Service']),
  Layer.succeed(TableRepository, {
    getRecord: (_session: unknown, _table: string, id: string) => Effect.succeed(quotes[id]),
  } as unknown as TableRepository['Service'])
)

/**
 * A quote desk: a scope table whose fields only the admin and the invoicing
 * role read, which a member may update and delete. A member lists only the
 * quotes a grant gives him the invoicing role on.
 */
const app = {
  name: 'quote-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'], write: ['admin', 'member'] },
        ],
      },
    },
  ],
} as unknown as App

/** The same desk, whose quotes every member reads and clients alone change. */
const portal = {
  ...app,
  auth: { ...app.auth, roles: [{ name: 'client' }, { name: 'reviewer' }] },
  tables: [
    {
      ...app.tables![0]!,
      permissions: { read: ['member', 'reviewer'], update: ['client'], delete: ['client'] },
      rowLevelPermissions: {
        read: { when: { field: 'reference', operator: 'neq', value: 'Archived' } },
      },
    },
  ],
} as unknown as App

const authorize = (userId: string, requests: readonly CallerWriteRequest[], desk: App = app) =>
  Effect.runPromise(
    authorizeCallerWrites(desk, buildSyntheticSession(userId), 'quotes', requests).pipe(
      Effect.provide(layer),
      withinReach(NEUTRAL_REACH)
    )
  )

const update = (recordId: string): CallerWriteRequest => ({
  op: 'update',
  tableName: 'quotes',
  recordId,
  change: { reference: 'DV-2026-0200' },
})

const remove = (recordId: string): CallerWriteRequest => ({
  op: 'delete',
  tableName: 'quotes',
  recordId,
})

describe('authorizeCallerWrites', () => {
  test('a member updates and deletes the quote his grant lists', async () => {
    expect(await authorize('hugo', [update('q1'), remove('q1')])).toEqual([true, true])
  })

  test('a quote his list does not admit is refused as a missing one, update and delete alike', async () => {
    expect(await authorize('hugo', [update('q2'), remove('q2')])).toEqual([false, false])
    expect(await authorize('hugo', [update('q404'), remove('q404')])).toEqual([false, false])
  })

  test('a create is not a write on a stored quote, and is not judged by his list', async () => {
    const create: CallerWriteRequest = {
      op: 'create',
      tableName: 'quotes',
      fields: { reference: 'DV-2026-0201' },
    }
    expect(await authorize('hugo', [create])).toEqual([true])
  })

  test('the admin, whose list admits every quote, writes on any stored quote', async () => {
    expect(await authorize('camille', [update('q2'), remove('q2')])).toEqual([true, true])
    expect(await authorize('camille', [update('q404')])).toEqual([false])
  })

  test('a role she is granted on one quote writes that quote, and no other she reads', async () => {
    const requests = [update('q1'), remove('q1'), update('q2'), remove('q2')]
    expect(await authorize('nadia', requests, portal)).toEqual([true, true, false, false])
  })

  test('many writes at once read her grants once', async () => {
    grantReads.length = 0
    await authorize('nadia', [update('q1'), remove('q1'), update('q2')], portal)
    expect(grantReads.toSorted()).toEqual(['client', 'reviewer'])
  })
})
