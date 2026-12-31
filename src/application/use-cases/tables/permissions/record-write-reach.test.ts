/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { rolesWriteRecords, withRowGrants } from './record-write-reach'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'

/** A scope table members read, and clients change and delete. */
const projects = {
  id: 1,
  name: 'projects',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
  permissions: { read: ['member'], update: ['client'], delete: ['client'] },
  rowLevelPermissions: {},
} as unknown as Table

const app = {
  name: 'portal',
  auth: { scopeTables: ['projects'] },
  tables: [projects],
} as unknown as App

const nadia = { accountRoles: ['member'], effectiveRoles: ['member', 'client'], allTables: app }
const paul = { accountRoles: ['client'], effectiveRoles: ['client'], allTables: app }

/** Runs `effect` over Nadia's one grant, and tells how many times her grants were read. */
const overGrants = async <A>(
  effect: Effect.Effect<A, never, DataSourceRepository | OrganizationBoundary>
) => {
  const reads: string[] = []
  const answer = await Effect.runPromise(
    Effect.provideService(withinReach(NEUTRAL_REACH)(effect), DataSourceRepository, {
      fetchUserAccessRoles: () => Effect.succeed(['client']),
      fetchUserAssignments: (_userId: string, table: string, role: string) =>
        Effect.sync(() => {
          reads.push(`${table}:${role}`)
          return ['p1', 'p2']
        }),
    } as unknown as DataSourceRepository['Service'])
  )
  return { answer, reads: reads.length }
}

const asking = (...ids: readonly string[]) => ({ userId: 'nadia', ids })

describe('rolesWriteRecords', () => {
  test('a batch of the records her grant names is hers, on one reading of her grants', async () => {
    const asked = rolesWriteRecords('write', projects, nadia, asking('p1', 'p2'))
    expect(await overGrants(asked)).toEqual({ answer: true, reads: 1 })
  })

  test('one record it does not name refuses the whole batch', async () => {
    const asked = rolesWriteRecords('delete', projects, nadia, asking('p1', 'p3'))
    expect(await overGrants(asked)).toEqual({ answer: false, reads: 1 })
  })

  test('her grants are not read when the role of her account writes', async () => {
    const asked = rolesWriteRecords('write', projects, paul, asking('p3'))
    expect(await overGrants(asked)).toEqual({ answer: true, reads: 0 })
  })
})

describe('withRowGrants', () => {
  test('records judged one at a time share one reading of her grants', async () => {
    const judged = Effect.flatMap(withRowGrants(projects, nadia, 'nadia'), (caller) =>
      Effect.forEach(['p1', 'p2', 'p3'], (id) =>
        rolesWriteRecords('write', projects, caller, asking(id))
      )
    )
    expect(await overGrants(judged)).toEqual({ answer: [true, true, false], reads: 1 })
  })

  test('nothing is read for a caller whose account writes', async () => {
    expect((await overGrants(withRowGrants(projects, paul, 'paul'))).reads).toBe(0)
  })
})
