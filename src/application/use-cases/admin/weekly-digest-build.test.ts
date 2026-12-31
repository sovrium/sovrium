/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { weeklyDigestSchema } from '@/domain/models/api/admin/notifications/weekly-digest'
import { assembleWeeklyDigest, type DigestFigures } from './weekly-digest-build'
import type { App } from '@/domain/models/app'

const app = { name: 'acme-ops', version: '2.3.1' } as unknown as App

const figures = (overrides: Partial<DigestFigures> = {}): DigestFigures => ({
  automations: {
    runs: 5,
    failures: 2,
    timedOut: 0,
    interrupted: 0,
    successRate: 0.6,
    topFailing: [{ name: 'order-sync', failures: 2, lastError: 'HTTP 500' }],
  },
  paused: [],
  tables: [
    { name: 'contacts', rows: 5, written: 3 },
    { name: 'deals', rows: 1, written: 0 },
  ],
  users: { newUsers: 2, activeUsers: 1 },
  submissions: 4,
  uploads: { files: 1, bytes: 1000 },
  storageBytes: 5000,
  databaseBytes: 90_000,
  connections: { healthy: 1, total: 2 },
  versionChanges: [],
  errors: [],
  release: undefined,
  attention: { unsetVariables: 0, expiredTokens: 0, pendingInvitations: 1 },
  ...overrides,
})

const window = {
  from: new Date('2026-09-18T08:00:00.000Z'),
  to: new Date('2026-09-25T08:00:00.000Z'),
  timezone: 'Europe/Paris',
  engineVersion: '0.28.0',
}

describe('assembleWeeklyDigest', () => {
  test('a first summary is a baseline: every change is null and there is no previous', () => {
    const digest = assembleWeeklyDigest(app, { ...window, previous: undefined }, figures())
    expect(digest.period).toEqual({
      start: '2026-09-18T08:00:00.000Z',
      end: '2026-09-25T08:00:00.000Z',
      timezone: 'Europe/Paris',
      baseline: true,
    })
    expect(digest.previous).toBeNull()
    expect(digest.data.tables.map((table) => table.rowsDelta)).toEqual([null, null])
    expect(digest.system.databaseBytesDelta).toBeNull()
    expect(digest.system.storageBytesDelta).toBeNull()
    expect(digest.app).toEqual({ name: 'acme-ops', version: '2.3.1', engineVersion: '0.28.0' })
  })

  test('a later summary carries changes against the previous one, and names it', () => {
    const before = assembleWeeklyDigest(
      app,
      { ...window, previous: undefined },
      figures({
        tables: [{ name: 'contacts', rows: 2, written: 2 }],
        storageBytes: 4000,
        databaseBytes: 100_000,
      })
    )
    const digest = assembleWeeklyDigest(
      app,
      { ...window, previous: { periodEnd: window.from, metrics: before } },
      figures()
    )
    expect(digest.period.baseline).toBe(false)
    expect(digest.previous).toEqual({ periodEnd: '2026-09-18T08:00:00.000Z' })
    const [contacts, deals] = digest.data.tables
    expect(contacts?.rowsDelta).toBe(3)
    // A table the previous summary did not know has nothing to compare with.
    expect(deals?.rowsDelta).toBeNull()
    expect(digest.system.storageBytesDelta).toBe(1000)
    expect(digest.system.databaseBytesDelta).toBe(-10_000)
  })

  test('an unreadable previous document makes the week a baseline', () => {
    const digest = assembleWeeklyDigest(
      app,
      { ...window, previous: { periodEnd: window.from, metrics: undefined } },
      figures()
    )
    expect(digest.period.baseline).toBe(true)
    expect(digest.previous).toBeNull()
  })

  test('the assembled document satisfies its own published schema', () => {
    const digest = assembleWeeklyDigest(app, { ...window, previous: undefined }, figures())
    expect(() => Schema.decodeSync(weeklyDigestSchema)(digest)).not.toThrow()
  })

  test('the release status is carried when a check answered, and the key is absent otherwise', () => {
    const release = {
      status: 'unknown',
      checkedAt: '2026-09-25T03:17:00.000Z',
      latestVersion: null,
      securityAdvisories: null,
    } as const
    const input = { ...window, previous: undefined }
    const checked = assembleWeeklyDigest(app, input, figures({ release }))
    expect(checked.system.release).toEqual(release)
    expect(Schema.decodeSync(weeklyDigestSchema)(checked)).toEqual(checked)
    expect('release' in assembleWeeklyDigest(app, input, figures()).system).toBe(false)
  })

  test('an app without a version is null on the wire', () => {
    const unversioned = { name: 'acme-ops' } as unknown as App
    const digest = assembleWeeklyDigest(unversioned, { ...window, previous: undefined }, figures())
    expect(digest.app.version).toBeNull()
  })
})
