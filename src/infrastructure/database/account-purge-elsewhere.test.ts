/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  OVERDUE_AFTER_MS,
  recordElsewhereDeferral,
  recordElsewhereSkipped,
} from './account-purge-elsewhere'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const deferral = { status: 'deferred', connection: 'ops-db', kind: 'unreachable' } as const

/** A trail held in memory, and the lines each log level received. */
const harness = (dueAt: number | undefined, now: number) => {
  const trail: Readonly<AuditLogEntry>[] = []
  const warnings: string[] = []
  const errors: string[] = []
  const deps = {
    now: () => now,
    warn: (message: string) => void warnings.push(message),
    error: (message: string) => void errors.push(message),
    dueAt: async () => dueAt,
    entriesSinceScheduled: async (_userId: string, action: string) =>
      trail
        .filter((entry) => entry.action === action)
        .map((entry) => entry.metadata as Readonly<Record<string, unknown>>),
    record: async (entry: Readonly<AuditLogEntry>) => void trail.push(entry),
  }
  return { trail, warnings, errors, deps }
}

const database = {} as DatabaseService

describe('recordElsewhereDeferral', () => {
  test('logs each sweep and records one deferral per kind of failure, naming no value', async () => {
    const { trail, warnings, deps } = harness(Date.now(), Date.now())
    await recordElsewhereDeferral(database, 'user-1', deferral, deps)
    await recordElsewhereDeferral(database, 'user-1', deferral, deps)
    await recordElsewhereDeferral(database, 'user-1', { ...deferral, kind: 'timed out' }, deps)
    expect(warnings).toHaveLength(3)
    expect(warnings[0]).toContain("connection 'ops-db' (unreachable)")
    expect(trail.map((entry) => [entry.action, entry.metadata])).toEqual([
      [AUDIT_ACTIONS.ACCOUNT_ERASURE_DEFERRED, { connection: 'ops-db', kind: 'unreachable' }],
      [AUDIT_ACTIONS.ACCOUNT_ERASURE_DEFERRED, { connection: 'ops-db', kind: 'timed out' }],
    ])
  })

  test('thirty days past due, logs an error once a day and records the overdue entry once', async () => {
    const dueAt = Date.UTC(2026, 0, 1)
    const late = dueAt + OVERDUE_AFTER_MS + 1000
    const { trail, errors, deps } = harness(dueAt, late)
    await recordElsewhereDeferral(database, 'user-2', deferral, deps)
    await recordElsewhereDeferral(database, 'user-2', deferral, deps)
    expect(errors).toHaveLength(1)
    const nextDay = harness(dueAt, late + 24 * 60 * 60 * 1000)
    await recordElsewhereDeferral(database, 'user-2', deferral, {
      ...nextDay.deps,
      error: deps.error,
      entriesSinceScheduled: deps.entriesSinceScheduled,
      record: deps.record,
    })
    expect(errors).toHaveLength(2)
    expect(
      trail.filter((entry) => entry.action === AUDIT_ACTIONS.ACCOUNT_ERASURE_OVERDUE)
    ).toHaveLength(1)
  })

  test('an erasure not yet thirty days past due is not overdue', async () => {
    const now = Date.now()
    const { trail, errors, deps } = harness(now - OVERDUE_AFTER_MS + 60_000, now)
    await recordElsewhereDeferral(database, 'user-3', deferral, deps)
    expect(errors).toEqual([])
    expect(trail.map((entry) => entry.action)).toEqual([AUDIT_ACTIONS.ACCOUNT_ERASURE_DEFERRED])
  })
})

describe('recordElsewhereSkipped', () => {
  test('records one entry naming the tables left and why, and nothing of the address', async () => {
    const { trail, warnings, deps } = harness(undefined, Date.now())
    const skip = {
      status: 'skipped',
      reason: 'address-not-verified',
      tables: ['customers', 'invoices'],
    } as const
    await recordElsewhereSkipped(database, 'user-2', skip, deps)
    expect(trail).toHaveLength(1)
    expect(trail[0]).toMatchObject({
      action: AUDIT_ACTIONS.ACCOUNT_ERASURE_ELSEWHERE_SKIPPED,
      resource: { type: 'user', id: 'user-2' },
      actor: { id: null, type: 'system' },
      metadata: { reason: 'address-not-verified', tables: ['customers', 'invoices'] },
    })
    expect(warnings).toEqual([])
  })
})
