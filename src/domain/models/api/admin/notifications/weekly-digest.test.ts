/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { weeklyDigestSchema, weeklyDigestTriggerResponseSchema } from './weekly-digest'
import type { WeeklyDigest } from './weekly-digest'

/** A baseline week: nothing earlier to compare with, so every change is null. */
const baselineDigest: WeeklyDigest = {
  v: 1,
  app: { name: 'acme-crm', version: '2.4.0', engineVersion: '0.28.0' },
  period: {
    start: '2026-09-14T22:00:00.000Z',
    end: '2026-09-21T22:00:00.000Z',
    timezone: 'Europe/Paris',
    baseline: true,
  },
  automations: {
    runs: 42,
    failures: 3,
    timedOut: 1,
    interrupted: 0,
    successRate: 39 / 42,
    topFailing: [{ name: 'order-sync', failures: 3, lastError: 'HTTP 500 from upstream' }],
    paused: [{ name: 'stock-levels', automatic: true, since: '2026-09-20T08:00:00.000Z' }],
  },
  data: {
    tables: [{ name: 'contacts', rows: 120, rowsDelta: null, written: 14 }],
    newUsers: 2,
    activeUsers: 5,
    submissions: 9,
    uploads: { files: 3, bytes: 48_213 },
  },
  system: {
    databaseBytes: 8_400_000,
    databaseBytesDelta: null,
    storageBytes: 1_200_000,
    storageBytesDelta: null,
    connections: { healthy: 1, total: 2 },
    versionChanges: [{ at: '2026-09-17T10:00:00.000Z', from: '0.27.0', to: '0.28.0' }],
    errors: [{ action: 'automation.run.failed', count: 3 }],
  },
  attention: { unsetVariables: 1, expiredTokens: 0, pendingInvitations: 2 },
  previous: null,
}

/** The following week, compared against the baseline. */
const comparedDigest: WeeklyDigest = {
  ...baselineDigest,
  period: {
    ...baselineDigest.period,
    start: '2026-09-21T22:00:00.000Z',
    end: '2026-09-28T22:00:00.000Z',
    baseline: false,
  },
  data: {
    ...baselineDigest.data,
    tables: [{ name: 'contacts', rows: 118, rowsDelta: -2, written: 6 }],
  },
  system: { ...baselineDigest.system, databaseBytesDelta: 16_384, storageBytesDelta: 0 },
  previous: { periodEnd: '2026-09-21T22:00:00.000Z' },
}

const decode = decodeSafe(weeklyDigestSchema)

describe('weeklyDigestSchema', () => {
  test('accepts a baseline week with every change null', () => {
    expect(decodeOrThrow(weeklyDigestSchema)(baselineDigest)).toEqual(baselineDigest)
  })

  test('accepts a compared week with signed changes, a shrinking table included', () => {
    expect(decodeOrThrow(weeklyDigestSchema)(comparedDigest)).toEqual(comparedDigest)
  })

  test('accepts a week in which nothing ran: the success rate is null', () => {
    const idle = {
      ...baselineDigest,
      automations: { ...baselineDigest.automations, runs: 0, failures: 0, successRate: null },
    }
    expect(decode(idle).success).toBe(true)
  })

  test('accepts an app that declares no version', () => {
    const unversioned = { ...baselineDigest, app: { ...baselineDigest.app, version: null } }
    expect(decode(unversioned).success).toBe(true)
  })

  test('accepts the release status, and a document stored before it existed', () => {
    const release = {
      status: 'security-update',
      checkedAt: '2026-09-21T09:58:14.000Z',
      latestVersion: '0.29.0',
      securityAdvisories: [{ id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: null }],
    } as const
    const withRelease = { ...baselineDigest, system: { ...baselineDigest.system, release } }
    expect(decodeOrThrow(weeklyDigestSchema)(withRelease).system.release).toEqual(release)
    expect(decodeOrThrow(weeklyDigestSchema)(baselineDigest).system.release).toBeUndefined()
  })

  test('dates a later check that failed, and accepts a release status without one', () => {
    const release = {
      status: 'security-update',
      checkedAt: '2026-09-20T09:58:14.000Z',
      checkFailedAt: '2026-09-21T10:02:41.000Z',
      latestVersion: '0.29.0',
      securityAdvisories: [{ id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: '0.29.0' }],
    } as const
    const system = { ...baselineDigest.system, release }
    expect(decodeOrThrow(weeklyDigestSchema)({ ...baselineDigest, system }).system.release).toEqual(
      release
    )
    const { checkFailedAt: _dropped, ...answered } = release
    expect(
      decodeOrThrow(weeklyDigestSchema)({
        ...baselineDigest,
        system: { ...baselineDigest.system, release: answered },
      }).system.release?.checkFailedAt
    ).toBeUndefined()
  })

  test('drops an advisory summary: the document carries identifiers, never free text', () => {
    const release = {
      status: 'security-update',
      checkedAt: '2026-09-21T09:58:14.000Z',
      latestVersion: '0.29.0',
      securityAdvisories: [
        {
          id: 'GHSA-r7q2-4m8x-9vfc',
          severity: 'high',
          fixedIn: '0.29.0',
          summary: 'Session cookie accepted after sign-out',
        },
      ],
    }
    const decoded = decodeOrThrow(weeklyDigestSchema)({
      ...baselineDigest,
      system: { ...baselineDigest.system, release },
    })
    expect(decoded.system.release?.securityAdvisories).toEqual([
      { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: '0.29.0' },
    ])
  })

  test('says what the check could not read with null, never by leaving it out', () => {
    const unread = {
      status: 'unknown',
      checkedAt: '2026-09-21T09:58:14.000Z',
      latestVersion: null,
      securityAdvisories: null,
    }
    const system = { ...baselineDigest.system, release: unread }
    expect(decode({ ...baselineDigest, system }).success).toBe(true)
    const { latestVersion: _dropped, ...silent } = unread
    expect(
      decode({ ...baselineDigest, system: { ...baselineDigest.system, release: silent } }).success
    ).toBe(false)
  })

  test('rejects a document of another version', () => {
    // The document is persisted: a v2 row must never be read by the v1 decoder.
    expect(decode({ ...baselineDigest, v: 2 }).success).toBe(false)
  })

  test('rejects a negative count', () => {
    const negative = { ...baselineDigest, data: { ...baselineDigest.data, newUsers: -1 } }
    expect(decode(negative).success).toBe(false)
  })

  test('rejects a fractional count', () => {
    const fractional = { ...baselineDigest, data: { ...baselineDigest.data, submissions: 1.5 } }
    expect(decode(fractional).success).toBe(false)
  })

  test('rejects a success rate outside [0, 1]', () => {
    const overOne = {
      ...baselineDigest,
      automations: { ...baselineDigest.automations, successRate: 1.2 },
    }
    expect(decode(overOne).success).toBe(false)
  })

  test('rejects more than five failing automations', () => {
    const six = Array.from({ length: 6 }, (_, index) => ({
      name: `automation-${index}`,
      failures: 1,
      lastError: null,
    }))
    const tooMany = {
      ...baselineDigest,
      automations: { ...baselineDigest.automations, topFailing: six },
    }
    expect(decode(tooMany).success).toBe(false)
  })

  test('rejects a last error longer than 200 characters', () => {
    const longError = {
      ...baselineDigest,
      automations: {
        ...baselineDigest.automations,
        topFailing: [{ name: 'order-sync', failures: 1, lastError: 'x'.repeat(201) }],
      },
    }
    expect(decode(longError).success).toBe(false)
  })

  test('rejects more than five audit error groups', () => {
    const six = Array.from({ length: 6 }, (_, index) => ({ action: `action.${index}`, count: 1 }))
    const tooMany = { ...baselineDigest, system: { ...baselineDigest.system, errors: six } }
    expect(decode(tooMany).success).toBe(false)
  })

  test('rejects an empty timezone', () => {
    const noZone = { ...baselineDigest, period: { ...baselineDigest.period, timezone: '' } }
    expect(decode(noZone).success).toBe(false)
  })

  test('rejects a missing section rather than defaulting it', () => {
    const { attention: _dropped, ...withoutAttention } = baselineDigest
    expect(decode(withoutAttention).success).toBe(false)
  })
})

describe('weeklyDigestTriggerResponseSchema', () => {
  test('accepts a delivered summary with its recipient count', () => {
    const response = { sent: true, recipients: 2, digest: baselineDigest }
    expect(decodeOrThrow(weeklyDigestTriggerResponseSchema)(response)).toEqual(response)
  })

  test('accepts a summary computed but not sent, to nobody', () => {
    const response = { sent: false, recipients: 0, digest: comparedDigest }
    expect(decodeSafe(weeklyDigestTriggerResponseSchema)(response).success).toBe(true)
  })

  test('rejects a response without its digest', () => {
    expect(
      decodeSafe(weeklyDigestTriggerResponseSchema)({ sent: true, recipients: 1 }).success
    ).toBe(false)
  })
})
