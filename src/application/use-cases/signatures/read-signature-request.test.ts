/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { SignatureEvidenceRepository } from '@/application/ports/repositories/signatures/signature-evidence-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { DynamicRecordRepository } from '@/application/ports/repositories/tables/dynamic-record-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { readSignatureRequestStatus } from '@/application/use-cases/signatures/read-signature-request'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { SignatureRequestRow } from '@/application/ports/repositories/signatures/signature-request-repository'
import type { App } from '@/domain/models/app'

/** Policies every signed-in account may read, but only once published (a row-level rule). */
const APP = {
  name: 'hr',
  tables: [
    {
      id: 1,
      name: 'policies',
      permissions: { read: 'authenticated' },
      fields: [{ id: 1, name: 'status', type: 'single-line-text' }],
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq', value: 'published' } },
      },
    },
  ],
} as unknown as App

/** The policies the store holds: one published, one draft. */
const ROWS: Readonly<Record<string, { readonly id: string; readonly status: string }>> = {
  '3': { id: '3', status: 'published' },
  '4': { id: '4', status: 'draft' },
}

/** Whether `row` passes the read scope a dynamic read carries (the shapes the gate builds). */
const passes = (node: unknown, row: Readonly<Record<string, unknown>>): boolean => {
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

/** A pending request on the policy `recordId`. */
const requestOn = (recordId: string) =>
  ({
    id: `req-${recordId}`,
    flowName: 'policy_ack',
    tableName: 'policies',
    recordId,
    status: 'pending',
    order: 'sequential',
    statements: {},
    sealLevel: 'none',
    documentHash: 'a'.repeat(64),
    createdAt: '2026-11-04T09:00:00.000Z',
    expiresAt: '2026-11-18T09:00:00.000Z',
  }) as unknown as SignatureRequestRow

/** Read the request on `recordId` as a signed-in reader holding `role`. */
const readAs = (role: string, recordId: string) =>
  Effect.runPromise(
    readSignatureRequestStatus({
      app: APP,
      requestId: `req-${recordId}`,
      session: { userId: 'reader-1' } as UserSession,
    }).pipe(
      Effect.map((answer) => ({ _tag: 'Ok' as const, id: answer.id })),
      Effect.catchTag('NotFoundError', () => Effect.succeed({ _tag: 'NotFound' as const })),
      Effect.provideService(SignatureRequestRepository, {
        read: () => Effect.succeed(requestOn(recordId)),
        signers: () => Effect.succeed([]),
      } as unknown as SignatureRequestRepository['Service']),
      Effect.provideService(SignatureEvidenceRepository, {
        readChain: () => Effect.succeed([]),
      } as unknown as SignatureEvidenceRepository['Service']),
      Effect.provideService(AuthRepository, {
        isActiveUser: () => Effect.succeed(true),
        getUserRole: () => Effect.succeed(role),
        getUserGroups: () => Effect.succeed([]),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(TableRepository, {} as unknown as TableRepository['Service']),
      Effect.provideService(DynamicRecordRepository, {
        list: (input: Parameters<DynamicRecordRepository['Service']['list']>[0]) => {
          const keys = (input.conditions?.[0]?.value as unknown[] | undefined) ?? []
          const rows = keys.flatMap((key) => {
            const row = ROWS[String(key)]
            return row === undefined ? [] : [row]
          })
          return Effect.succeed(
            rows.filter((row) => input.readScope === undefined || passes(input.readScope, row))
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

describe('readSignatureRequestStatus — the record read with its row-level rules', () => {
  test('a viewer the row-level read rule admits opens the request', async () => {
    expect(await readAs('viewer', '3')).toEqual({ _tag: 'Ok', id: 'req-3' })
  })

  test('a viewer whose table read passes but whose row-level rule refuses gets the not-found', async () => {
    expect(await readAs('viewer', '4')).toEqual({ _tag: 'NotFound' })
  })

  test('an admin still opens the request the row-level rule would refuse', async () => {
    expect(await readAs('admin', '4')).toEqual({ _tag: 'Ok', id: 'req-4' })
  })

  test('a request whose record is gone is not found, even for an admin', async () => {
    expect(await readAs('admin', '9')).toEqual({ _tag: 'NotFound' })
    expect(await readAs('viewer', '9')).toEqual({ _tag: 'NotFound' })
  })
})
