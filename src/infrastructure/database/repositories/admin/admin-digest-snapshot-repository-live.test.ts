/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { desc } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { adminDigestSnapshots } from '@/infrastructure/database/drizzle/schema-sqlite/admin-digest'
import { decodeStoredDigest, pickLatestSnapshot } from './admin-digest-snapshot-repository-live'

const stored = {
  v: 1,
  app: { name: 'test-app', version: null, engineVersion: '0.0.0' },
  period: {
    start: '2026-09-11T08:00:00.000Z',
    end: '2026-09-18T08:00:00.000Z',
    timezone: 'UTC',
    baseline: true,
  },
  automations: {
    runs: 0,
    failures: 0,
    timedOut: 0,
    interrupted: 0,
    successRate: null,
    topFailing: [],
    paused: [],
  },
  data: {
    tables: [],
    newUsers: 0,
    activeUsers: 0,
    submissions: 0,
    uploads: { files: 0, bytes: 0 },
  },
  system: {
    databaseBytes: 1,
    databaseBytesDelta: null,
    storageBytes: 0,
    storageBytesDelta: null,
    connections: { healthy: 0, total: 0 },
    versionChanges: [],
    errors: [],
  },
  attention: { unsetVariables: 0, expiredTokens: 0, pendingInvitations: 0 },
  previous: null,
}

describe('decodeStoredDigest', () => {
  test('reads a version-1 document, as an object or as JSON text', () => {
    expect(decodeStoredDigest(stored)?.period.end).toBe('2026-09-18T08:00:00.000Z')
    expect(decodeStoredDigest(JSON.stringify(stored))?.v).toBe(1)
  })

  test('a document this build cannot read is undefined, never a guess', () => {
    expect(decodeStoredDigest({ ...stored, v: 2 })).toBeUndefined()
    expect(decodeStoredDigest('not json')).toBeUndefined()
    expect(decodeStoredDigest(undefined)).toBeUndefined()
  })
})

/** The newest candidate rows exactly as the SQLite driver hands them back. */
const readCandidates = (rows: ReadonlyArray<readonly [string, unknown, unknown, unknown]>) => {
  const sqlite = new Database(':memory:')
  sqlite.run(
    `CREATE TABLE system_admin_digest_snapshots (
      id TEXT PRIMARY KEY, period_start INTEGER NOT NULL, period_end INTEGER NOT NULL,
      sent_at INTEGER, recipient_count INTEGER NOT NULL DEFAULT 0, metrics TEXT NOT NULL)`
  )
  rows.forEach(([id, start, end, sentAt]) =>
    sqlite.run('INSERT INTO system_admin_digest_snapshots VALUES (?, ?, ?, ?, 1, ?)', [
      id,
      start,
      end,
      sentAt,
      JSON.stringify(stored),
    ] as never)
  )
  return drizzle({ client: sqlite })
    .select()
    .from(adminDigestSnapshots)
    .orderBy(desc(adminDigestSnapshots.periodEnd))
    .limit(5)
    .all() as ReadonlyArray<Readonly<Record<string, unknown>>>
}

describe('pickLatestSnapshot', () => {
  const GOOD_START = Date.parse('2026-09-11T08:00:00.000Z')
  const GOOD_END = Date.parse('2026-09-18T08:00:00.000Z')

  test('a TEXT period end sorts first on SQLite and is skipped for the readable row', () => {
    const rows = readCandidates([
      ['good', GOOD_START, GOOD_END, GOOD_END],
      ['bad', GOOD_START, 'not a date', null],
    ])

    expect(rows[0]?.['id']).toBe('bad')
    const latest = pickLatestSnapshot(rows)
    expect(latest?.id).toBe('good')
    expect(latest?.periodEnd.toISOString()).toBe('2026-09-18T08:00:00.000Z')
    expect(latest?.sentAt?.getTime()).toBe(GOOD_END)
  })

  test('an unreadable sent-at reads as not delivered, not as a rejected row', () => {
    const latest = pickLatestSnapshot([
      {
        id: 'x',
        periodStart: new Date(GOOD_START),
        periodEnd: new Date(GOOD_END),
        sentAt: new Date(Number.NaN),
      },
    ])

    expect(latest?.id).toBe('x')
    expect(latest?.sentAt).toBeUndefined()
  })

  test('no readable row at all is undefined, never an Invalid Date', () => {
    expect(
      pickLatestSnapshot([{ id: 'x', periodStart: 'nope', periodEnd: new Date(Number.NaN) }])
    ).toBeUndefined()
    expect(pickLatestSnapshot([])).toBeUndefined()
  })
})
