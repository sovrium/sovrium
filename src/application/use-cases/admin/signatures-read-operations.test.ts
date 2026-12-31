/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { DynamicRecordRepository } from '@/application/ports/repositories/tables/dynamic-record-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { requestsTheReaderMayOpen } from '@/application/use-cases/admin/signatures-read-operations'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import type { SignatureRequestWithSigners } from '@/application/ports/repositories/signatures/signature-request-repository'
import type { App } from '@/domain/models/app'

/**
 * Contracts only an admin may read, offer letters every signed-in account may
 * read, and policies every signed-in account may read, but only once published
 * (a row-level `read.when` rule).
 */
const APP = {
  name: 'hr',
  tables: [
    { id: 1, name: 'contracts', permissions: { read: ['admin'] }, fields: [] },
    { id: 2, name: 'offer_letters', permissions: { read: 'authenticated' }, fields: [] },
    {
      id: 3,
      name: 'policies',
      permissions: { read: 'authenticated' },
      fields: [{ id: 1, name: 'status', type: 'single-line-text' }],
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq', value: 'published' } },
      },
    },
  ],
} as unknown as App

const request = (id: string, tableName: string, recordId: string): SignatureRequestWithSigners => ({
  id,
  flowName: `${tableName}_flow`,
  tableName,
  recordId,
  status: 'pending',
  order: 'sequential',
  statements: {},
  sealLevel: 'none',
  createdAt: '2026-11-04T09:00:00.000Z',
  signers: [],
})

const REQUESTS = [
  request('r1', 'contracts', '1'),
  request('r2', 'offer_letters', '7'),
  request('r3', 'offer_letters', '8'),
  request('r4', 'removed_table', '1'),
  request('r5', 'offer_letters', '7'),
]

/** The policies rows the store holds: one published, one draft. */
const POLICY_ROWS: Readonly<Record<string, { readonly id: string; readonly status: string }>> = {
  '3': { id: '3', status: 'published' },
  '4': { id: '4', status: 'draft' },
}

type Row = Readonly<Record<string, unknown>>

/** Whether `row` passes the read scope a dynamic read carries (the shapes the gate builds). */
const passes = (node: unknown, row: Row): boolean => {
  const clause = node as {
    readonly and?: readonly unknown[]
    readonly field?: string
    readonly operator?: string
    readonly value?: unknown
  }
  if (clause.and !== undefined) return clause.and.every((child) => passes(child, row))
  if (clause.operator === 'isNull') return row[clause.field ?? ''] === undefined
  if (clause.operator === 'in')
    return (clause.value as unknown[]).map(String).includes(String(row[clause.field ?? '']))
  return row[clause.field ?? ''] === clause.value
}

/**
 * Run the gate as `role` over `requests`, with `present` the ids each table
 * still holds; the reads it made.
 */
const gateAs = async (
  role: string,
  present: Readonly<Record<string, readonly string[]>>,
  requests: readonly SignatureRequestWithSigners[] = REQUESTS
) => {
  const reads: { readonly tableName: string; readonly ids: unknown }[] = []
  const kept = await Effect.runPromise(
    requestsTheReaderMayOpen(APP, requests, 'reader-1').pipe(
      Effect.provideService(AuthRepository, {
        isActiveUser: () => Effect.succeed(true),
        getUserRole: () => Effect.succeed(role),
        getUserGroups: () => Effect.succeed([]),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(TableRepository, {} as unknown as TableRepository['Service']),
      Effect.provideService(DynamicRecordRepository, {
        list: (input: Parameters<DynamicRecordRepository['Service']['list']>[0]) => {
          const ids = input.conditions?.[0]?.value
          reads.push({ tableName: input.table, ids })
          const rows = (present[input.table] ?? []).map((id): Row => POLICY_ROWS[id] ?? { id })
          return Effect.succeed(
            rows.filter(
              (row) =>
                (ids as unknown[]).map(String).includes(String(row['id'])) &&
                (input.readScope === undefined || passes(input.readScope, row))
            )
          )
        },
      } as unknown as DynamicRecordRepository['Service']),
      Effect.provideService(DataSourceRepository, {
        fetchUserAssignments: () => Effect.succeed([]),
        fetchUserAccessRoles: () => Effect.succeed([]),
      } as unknown as DataSourceRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { ids: kept.map((kept) => kept.id), reads }
}

describe('requestsTheReaderMayOpen — the list holds what the request page opens', () => {
  test('a viewer sees only the requests of a table her role may read', async () => {
    const { ids } = await gateAs('viewer', { contracts: ['1'], offer_letters: ['7', '8'] })
    expect(ids).toEqual(['r2', 'r3', 'r5'])
  })

  test('an admin sees every declared table, never a table the config no longer declares', async () => {
    const { ids } = await gateAs('admin', { contracts: ['1'], offer_letters: ['7', '8'] })
    expect(ids).toEqual(['r1', 'r2', 'r3', 'r5'])
  })

  test('a request whose record is gone leaves the list, for every reader', async () => {
    expect((await gateAs('admin', { contracts: ['1'], offer_letters: ['8'] })).ids).toEqual([
      'r1',
      'r3',
    ])
    expect((await gateAs('viewer', { offer_letters: [] })).ids).toEqual([])
  })

  test('records are read once per admitted table, over its distinct listed ids', async () => {
    const { reads } = await gateAs('viewer', { offer_letters: ['7', '8'] })
    expect(reads).toEqual([{ tableName: 'offer_letters', ids: ['7', '8'] }])
  })

  test('a viewer whose row-level read rule refuses a record does not see its request', async () => {
    const policies = [request('p1', 'policies', '3'), request('p2', 'policies', '4')]
    const { ids, reads } = await gateAs('viewer', { policies: ['3', '4'] }, policies)
    expect(ids).toEqual(['p1'])
    expect(reads).toEqual([{ tableName: 'policies', ids: ['3', '4'] }])
  })

  test('an admin still sees a request whose record the row-level rule would refuse', async () => {
    const policies = [request('p1', 'policies', '3'), request('p2', 'policies', '4')]
    expect((await gateAs('admin', { policies: ['3', '4'] }, policies)).ids).toEqual(['p1', 'p2'])
  })
})
