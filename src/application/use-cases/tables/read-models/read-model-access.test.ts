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
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { readModelAccess } from './read-model-access'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'

/** The ports the access judgement reads: nobody signs in on these apps, so none answers a person. */
const ports = Layer.mergeAll(
  Layer.succeed(AuthRepository, {
    isActiveUser: () => Effect.succeed(false),
    getUserRole: () => Effect.undefined,
    getUserGroups: () => Effect.succeed([]),
    findUserEmailById: () => Effect.undefined,
  } as unknown as AuthRepository['Service']),
  Layer.succeed(DataSourceRepository, {
    fetchUserAssignments: () => Effect.succeed([]),
    fetchUserAccessRoles: () => Effect.succeed([]),
  } as unknown as DataSourceRepository['Service']),
  Layer.succeed(TableRepository, {} as unknown as TableRepository['Service'])
)

const visitor = { userId: GUEST_USER_ID, token: '' } as unknown as UserSession

const field = (id: number, name: string, type = 'single-line-text') => ({ id, name, type })

/** A village hall's site: no `auth` block, a public table with a read rule and a staff-only field. */
const noAuthApp = {
  name: 'village-hall',
  tables: [
    {
      id: 1,
      name: 'notices',
      fields: [field(1, 'title'), field(2, 'staff_note'), field(3, 'published', 'checkbox')],
      permissions: { read: 'all', fields: [{ field: 'staff_note', read: ['admin'] }] },
      rowLevelPermissions: {
        read: { when: { field: 'published', operator: 'eq', value: true } },
      },
    },
    {
      id: 2,
      name: 'ledger',
      fields: [field(1, 'amount', 'decimal')],
      permissions: { read: 'admin' },
    },
  ],
} as unknown as App

const tablesOf = (app: App) => app.tables ?? []

const judge = (app: App) =>
  Effect.runPromise(
    readModelAccess(app, visitor, tablesOf(app)).pipe(
      Effect.provide(ports),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('readModelAccess on an app with no auth block', () => {
  test('applies the table read rule as the records API does: only the rows it admits', async () => {
    const { access } = await judge(noAuthApp)
    const notices = access.get('notices')
    expect(notices).toBeDefined()
    expect(notices?.rows).toBeDefined()
    expect(JSON.stringify(notices?.rows)).toContain('published')
  })

  test('withholds a field her field read grant withholds', async () => {
    const { access } = await judge(noAuthApp)
    const notices = access.get('notices')
    expect(notices?.readable('title')).toBe(true)
    expect(notices?.readable('staff_note')).toBe(false)
  })

  test('refuses a table that does not open read to everyone', async () => {
    const { access, reader } = await judge(noAuthApp)
    expect(access.get('ledger')).toBeUndefined()
    expect(reader.signedOut).toBe(true)
  })
})
