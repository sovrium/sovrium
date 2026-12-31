/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { isGuestAccountDue } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { GUEST_SWEEP_PAGE, sweepIdleGuestAccounts } from './guest-account-sweep'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 10, 11)
const STRATEGY = { role: 'guest', deleteAfterDays: 7 }
const NO_DATABASE = {} as DatabaseService
const SCOPE = { appTables: [], app: { name: 'boite-a-recettes', runs: {} } }

interface Guest {
  readonly id: string
  readonly createdAt: number
  readonly lastSessionUse: number | undefined
}

/** `count` guests, ids `g0000…`, every third one used yesterday, the rest idle for 9 days. */
const guests = (count: number): readonly Guest[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `g${String(index).padStart(5, '0')}`,
    createdAt: NOW - 9 * DAY,
    lastSessionUse: index % 3 === 0 ? NOW - DAY : NOW - 9 * DAY,
  }))

/**
 * The store's due-guest read over `rows`: the due ones not yet claimed, by id
 * after the cursor, a page at a time, as the SQL answers it.
 */
const duePagesOf =
  (rows: readonly Guest[], claimed: ReadonlySet<string>, reads: string[]) =>
  async (cursor: string, cutoff: number) => {
    reads.push(cursor)
    return rows
      .filter((row) => row.id > cursor && !claimed.has(row.id) && isGuestAccountDue(row, cutoff))
      .slice(0, GUEST_SWEEP_PAGE)
      .map((row) => row.id)
  }

const erasedAs = (erased: string[]) => async (userId: string) => {
  erased.push(userId)
  return { _tag: 'Erased' } as never
}

describe('the guest-account sweep', () => {
  test('reaches every due guest, page after page, whatever the number of guests', async () => {
    // Many pages of guests: every due one is reached.
    const rows = guests(12_000)
    const reads: string[] = []
    const claimed = new Set<string>()
    const erased: string[] = []
    const recorded: AuditLogEntry[] = []
    const count = await sweepIdleGuestAccounts(NO_DATABASE, STRATEGY, SCOPE, {
      now: () => NOW,
      readDuePage: duePagesOf(rows, claimed, reads),
      claim: async (ids) => {
        for (const id of ids) claimed.add(id)
        return ids
      },
      stillGuest: async () => true,
      purge: erasedAs(erased),
      record: async (entry) => {
        recorded.push(entry)
      },
    })
    const idle = rows.filter((_, index) => index % 3 !== 0).map((row) => row.id)
    expect(count).toBe(idle.length)
    expect(erased).toEqual(idle)
    // Due guests only, 500 a page, until a short page: 16 full pages and an empty one.
    expect(reads).toHaveLength(Math.floor(idle.length / GUEST_SWEEP_PAGE) + 1)
    // One entry for the pass, the number and never an id.
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({
      action: 'user.anonymous.expired',
      metadata: { deleted: idle.length },
    })
    expect(JSON.stringify(recorded[0])).not.toContain('g00001')
  })

  test('erases only the guests this pass claimed, and records nothing when it erased none', async () => {
    const erased: string[] = []
    const recorded: AuditLogEntry[] = []
    const count = await sweepIdleGuestAccounts(NO_DATABASE, STRATEGY, SCOPE, {
      now: () => NOW,
      readDuePage: duePagesOf(guests(2), new Set(), []),
      // Another process won both.
      claim: async () => [],
      stillGuest: async () => true,
      purge: erasedAs(erased),
      record: async (entry) => {
        recorded.push(entry)
      },
    })
    expect(count).toBe(0)
    expect(erased).toEqual([])
    expect(recorded).toEqual([])
  })

  test('keeps a claimed guest who signed up before her erasure', async () => {
    const erased: string[] = []
    const count = await sweepIdleGuestAccounts(NO_DATABASE, STRATEGY, SCOPE, {
      now: () => NOW,
      readDuePage: duePagesOf(guests(3), new Set(), []),
      claim: async (ids) => ids,
      // g00001 upgraded between the claim and her erasure.
      stillGuest: async (userId) => userId !== 'g00001',
      purge: erasedAs(erased),
      record: async () => undefined,
    })
    expect(erased).toEqual(['g00002'])
    expect(count).toBe(1)
  })

  test('selects due guests in SQL and claims by compare-and-set on an unclaimed guest', () => {
    const source = readFileSync(join(import.meta.dir, 'guest-account-sweep.ts'), 'utf8')
    expect(source).toContain('AND u."scheduledErasureAt" IS NULL')
    expect(source).toContain('LIMIT ${GUEST_SWEEP_PAGE}')
    expect(source).toContain('AND is_anonymous = ${true} AND "scheduledErasureAt" IS NULL')
    expect(source).toContain('purgeAccount(userId, appTables, app, liveErasureSeams(database))')
  })
})
