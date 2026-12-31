/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { peopleAdmittedToRow } from './row-read-admission'
import type { App } from '@/domain/models/app'

/** A table computed only from `payslips`, which only an admin may read. */
const costs = {
  name: 'atelier-costs',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'payslips',
      fields: [
        { id: 1, name: 'gross', type: 'integer' },
        {
          id: 2,
          name: 'team',
          type: 'relationship',
          relatedTable: 'team_costs',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 2,
      name: 'team_costs',
      fields: [
        {
          id: 1,
          name: 'payslips',
          type: 'relationship',
          relatedTable: 'payslips',
          relationType: 'one-to-many',
          reciprocalField: 'team',
        },
        { id: 2, name: 'payslip_count', type: 'count', relationshipField: 'payslips' },
        {
          id: 3,
          name: 'gross_total',
          type: 'rollup',
          relationshipField: 'payslips',
          relatedField: 'gross',
          aggregation: 'SUM',
        },
      ],
      permissions: { read: 'all' },
    },
  ],
} as unknown as App

/** A data source holding no grant, counting every grant lookup it answers. */
const probe = () => {
  const calls = { lookups: 0 }
  const layer = Layer.succeed(DataSourceRepository, {
    fetchUsersAccessRoles: () => {
      calls.lookups += 1
      return Effect.succeed(new Map())
    },
    fetchUsersAssignments: () => {
      calls.lookups += 1
      return Effect.succeed(new Map())
    },
  } as unknown as DataSourceRepository['Service'])
  return { calls, layer }
}

describe('peopleAdmittedToRow', () => {
  test('admits no person whose role reads none of the table a computed-only table is read from', async () => {
    const { calls, layer } = probe()
    const people = [
      { id: 'alice', role: 'admin', groups: [] },
      { id: 'bob', role: 'member', groups: [] },
    ]
    const admitted = await Effect.runPromise(
      peopleAdmittedToRow(costs, 'team_costs', people, '1').pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect([...admitted]).toEqual(['alice'])
    // Not a scope table: the answer comes from the schema, at no query.
    expect(calls.lookups).toBe(0)
  })

  test('admits every person on a table read through no other table', async () => {
    const { layer } = probe()
    const people = [{ id: 'bob', role: 'member', groups: [] }]
    const admitted = await Effect.runPromise(
      peopleAdmittedToRow(costs, 'payslips', people, '1').pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect([...admitted]).toEqual(['bob'])
  })
})
