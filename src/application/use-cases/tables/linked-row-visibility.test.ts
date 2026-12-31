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
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { narrowLinkedRecordIds, type LinkReader } from './linked-row-visibility'
import { withReaderConditions } from './list-filter-for-reader'
import type { App } from '@/domain/models/app'

/** People and the calls pointing at them, `calls` declared with `extra`. */
const agency = (extra: Readonly<Record<string, unknown>> = {}): App =>
  ({
    name: 'agency',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'people',
        permissions: { read: 'all' },
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            ...{ id: 2, name: 'calls', type: 'relationship', relatedTable: 'calls' },
            ...{ relationType: 'one-to-many', reciprocalField: 'person' },
          },
        ],
      },
      {
        id: 2,
        name: 'calls',
        permissions: { read: 'all' },
        fields: [
          { id: 1, name: 'scope', type: 'single-line-text' },
          {
            ...{ id: 2, name: 'person', type: 'relationship', relatedTable: 'people' },
            relationType: 'many-to-one',
          },
        ],
        ...extra,
      },
    ],
  }) as unknown as App

const openCallsOnly = {
  rowLevelPermissions: { read: { when: { field: 'scope', operator: 'eq', value: 'open' } } },
}
const ownCallsOnly = {
  rowLevelPermissions: {
    read: { when: { field: 'scope', operator: 'eq', value: '$currentUser.id' } },
  },
}

/** The ports: no grant for anyone, and a table read that fails the test. */
const ports = Layer.mergeAll(
  Layer.succeed(AuthRepository, {
    findUserEmailById: () => Effect.void,
  } as unknown as AuthRepository['Service']),
  Layer.succeed(DataSourceRepository, {
    fetchUserAccessRoles: () => Effect.succeed([]),
    fetchUserAssignments: () => Effect.succeed([]),
  } as unknown as DataSourceRepository['Service']),
  Layer.succeed(TableRepository, {
    listRecords: () => Effect.die('no linked record is read to ask whether one is there'),
  } as unknown as TableRepository['Service'])
)

const readerWith = (role: string) =>
  ({ session: { userId: 'u-nadia' }, role, groups: [] }) as unknown as LinkReader

/** Which calls count when the people list is asked for those never called. */
const countedFor = async (app: App, role: string) => {
  const reader = { role, groups: [], signedOut: false }
  const asked = withReaderConditions(
    { and: [{ field: 'calls', operator: 'isEmpty' }] },
    { app, tableName: 'people', reader }
  )
  const read = await Effect.runPromise(
    narrowLinkedRecordIds(app, asked, readerWith(role)).pipe(
      Effect.provide(ports),
      withinReach(NEUTRAL_REACH)
    )
  )
  return (read.and[0] as unknown as { readonly value: { readonly counted?: unknown } }).value
    .counted
}

describe('a records list asked for the records with no linked record', () => {
  test('counts every linked record where the related table hides none', async () => {
    expect(await countedFor(agency(), 'member')).toBe('every-row')
  })

  test('counts only the linked records her row rule admits, as a condition', async () => {
    expect(await countedFor(agency(openCallsOnly), 'member')).toEqual({
      rule: { and: [{ field: 'scope', operator: 'equals', value: 'open' }] },
    })
    expect(await countedFor(agency(ownCallsOnly), 'member')).toEqual({
      rule: { and: [{ field: 'scope', operator: 'equals', value: 'u-nadia' }] },
    })
  })

  test('counts every one for an admin, whom no rule holds', async () => {
    expect(await countedFor(agency(openCallsOnly), 'admin')).toBe('every-row')
  })

  test('counts none where the related table refuses her', async () => {
    expect(await countedFor(agency({ permissions: { read: ['admin'] } }), 'member')).toBe('no-row')
  })
})
