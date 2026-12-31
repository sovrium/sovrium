/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeSafe, decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminAttentionResponseSchema } from './attention'

/**
 * Unit tier for `GET /api/admin/attention`'s wire contract.
 *
 * What this tier can see that the E2E specs cannot: the REJECTIONS. An HTTP
 * caller has no way to make the endpoint emit a negative count, a malformed
 * timestamp, or an empty `degraded` — those are producer bugs, and the schema
 * is the only thing standing between one and a published response. So the
 * accept-cases here are a sanity floor and the reject-cases are the point.
 */

const BOOT = '2026-09-16T08:14:02.000Z'

/** Every tile sub-line at zero — spread into the fixtures below. */
const zeroTiles = {
  tableFields: 0,
  automationsDisabled: 0,
  agentsSystem: 0,
  bucketsSystem: 0,
  bucketsS3: 0,
  bucketsLocal: 0,
  linksConfig: 0,
  linksDb: 0,
  usersBanned: 0,
  teams: 0,
}

/** The instance health facts, as `GET /api/admin/instance` names them. */
const instanceHealth = {
  version: '2.4.0',
  bootedAt: '2026-09-16T08:00:00.000Z',
  database: 'sqlite',
  storage: 'local',
  aiProvider: null,
}

/** A busy instance: all six cells, with their tile sub-lines. */
const populated = {
  since: BOOT,
  failedRuns: 4,
  failedRunsDetail: 'deal-won-invoice ×2 · quote-to-pdf ×2',
  variablesUnset: 1,
  variablesUnsetDetail: 'WORKSHOP_TZ',
  tokensExpired: 1,
  tokensExpiredDetail: 'slack-notify · slack',
  invitationsPending: 2,
  invitationsPendingDetail: 'oldest 4 days',
  recentSubmissions: 9,
  recentSubmissionsDetail: 'quote-request · 6 today',
  automationsPaused: 1,
  automationsPausedDetail: 'lead-enrich · since 9 Sep 16:20',
  findingsCount: 3,
  findingsDetail: '1 critical · 2 warnings',
  // All six attention figures above are non-zero — a count of items, not the
  // sum (20) of their figures. The paused automation is not an item.
  attentionItems: 6,
  tableFields: 34,
  automationsDisabled: 1,
  agentsSystem: 1,
  bucketsSystem: 1,
  bucketsS3: 2,
  bucketsLocal: 1,
  linksConfig: 1,
  linksDb: 3,
  usersBanned: 1,
  teams: 2,
  ...instanceHealth,
  generatedAt: '2026-09-16T09:41:17.330Z',
}

/**
 * The quiet instance every fresh self-hoster sees: nothing wrong, nothing
 * configured. Each cell is `0` with an EMPTY detail, and `degraded` is absent.
 */
const quiet = {
  since: BOOT,
  failedRuns: 0,
  failedRunsDetail: '',
  variablesUnset: 0,
  variablesUnsetDetail: '',
  tokensExpired: 0,
  tokensExpiredDetail: '',
  invitationsPending: 0,
  invitationsPendingDetail: '',
  recentSubmissions: 0,
  recentSubmissionsDetail: '',
  automationsPaused: 0,
  automationsPausedDetail: '',
  findingsCount: 0,
  findingsDetail: '',
  attentionItems: 0,
  ...zeroTiles,
  ...instanceHealth,
  generatedAt: '2026-09-16T09:41:17.330Z',
}

describe('adminAttentionResponseSchema', () => {
  test('accepts a busy instance — six cells with details and the tile sub-lines', () => {
    const result = decodeOrThrow(adminAttentionResponseSchema)(populated)

    expect(result.since).toBe(BOOT)
    expect(result.failedRuns).toBe(4)
    expect(result.failedRunsDetail).toBe('deal-won-invoice ×2 · quote-to-pdf ×2')
    expect(result.variablesUnsetDetail).toBe('WORKSHOP_TZ')
    expect(result.automationsPaused).toBe(1)
    expect(result.tableFields).toBe(34)
    expect(result.linksDb).toBe(3)
  })

  test('requires the System Agent sub-line', () => {
    expect(decodeOrThrow(adminAttentionResponseSchema)(populated).agentsSystem).toBe(1)
    const { agentsSystem: _dropped, ...withoutSystem } = populated
    expect(() => decodeOrThrow(adminAttentionResponseSchema)(withoutSystem)).toThrow()
  })

  test('requires the built-in bucket sub-line, and rejects a negative or fractional count', () => {
    expect(decodeOrThrow(adminAttentionResponseSchema)(populated).bucketsSystem).toBe(1)
    const { bucketsSystem: _dropped, ...withoutSystem } = populated
    expect(() => decodeOrThrow(adminAttentionResponseSchema)(withoutSystem)).toThrow()
    expect(() =>
      decodeOrThrow(adminAttentionResponseSchema)({ ...populated, bucketsSystem: -1 })
    ).toThrow()
    expect(() =>
      decodeOrThrow(adminAttentionResponseSchema)({ ...populated, bucketsSystem: 0.5 })
    ).toThrow()
  })

  test('carries the instance health facts, and refuses a database engine it does not name', () => {
    const result = decodeOrThrow(adminAttentionResponseSchema)(populated)
    expect(result.version).toBe('2.4.0')
    expect(result.database).toBe('sqlite')
    expect(result.aiProvider).toBeNull()
    const { bootedAt: _bootedAt, ...withoutBoot } = populated
    expect(decodeSafe(adminAttentionResponseSchema)(withoutBoot).success).toBe(false)
    expect(
      decodeSafe(adminAttentionResponseSchema)({ ...populated, database: 'mysql' }).success
    ).toBe(false)
  })

  describe('instance health — uptime and one verdict per part', () => {
    const healthy = {
      ...populated,
      uptimeMs: 5_475_330,
      health: 'healthy',
      databaseHealth: 'healthy',
      storageHealth: 'healthy',
    }

    test('accepts a healthy instance with no AI provider, which carries no AI verdict', () => {
      const result = decodeOrThrow(adminAttentionResponseSchema)(healthy)
      expect(result.uptimeMs).toBe(5_475_330)
      expect(result.health).toBe('healthy')
      expect(result.aiProviderHealth).toBeUndefined()
    })

    test('accepts a degraded AI provider beside a healthy database and storage', () => {
      const result = decodeOrThrow(adminAttentionResponseSchema)({
        ...healthy,
        aiProvider: 'openai',
        aiProviderHealth: 'degraded',
        health: 'degraded',
      })
      expect(result.aiProviderHealth).toBe('degraded')
      expect(result.health).toBe('degraded')
    })

    test('stays decodable without any of them — every health key is additive', () => {
      expect(decodeSafe(adminAttentionResponseSchema)(populated).success).toBe(true)
    })

    test('refuses a third verdict, and a negative or fractional uptime', () => {
      for (const body of [
        { ...healthy, health: 'unknown' },
        { ...healthy, databaseHealth: 'ok' },
        { ...healthy, uptimeMs: -1 },
        { ...healthy, uptimeMs: 1.5 },
      ]) {
        expect(decodeSafe(adminAttentionResponseSchema)(body).success).toBe(false)
      }
    })
  })

  test('accepts the quiet instance — every cell 0 with an empty detail', () => {
    const result = decodeOrThrow(adminAttentionResponseSchema)(quiet)

    expect(result.failedRuns).toBe(0)
    expect(result.failedRunsDetail).toBe('')
    expect(result.teams).toBe(0)
  })

  test('carries the findings item and the attention list size beside the six cells', () => {
    const busy = decodeOrThrow(adminAttentionResponseSchema)(populated)
    expect(busy.findingsCount).toBe(3)
    expect(busy.findingsDetail).toBe('1 critical · 2 warnings')
    expect(busy.attentionItems).toBe(6)

    const calm = decodeOrThrow(adminAttentionResponseSchema)(quiet)
    expect(calm.findingsCount).toBe(0)
    expect(calm.findingsDetail).toBe('')
    expect(calm.attentionItems).toBe(0)
  })

  test('requires the findings item and the attention list size — a dropped key is not "none"', () => {
    // A page drawing "All clear" off `attentionItems: 0` must never read an
    // ABSENT key as a zero: that is the calm-where-the-truth-is-unknown failure
    // the `degraded` marker exists to prevent.
    for (const key of ['findingsCount', 'findingsDetail', 'attentionItems'] as const) {
      const { [key]: _dropped, ...without } = populated
      expect(decodeSafe(adminAttentionResponseSchema)(without).success).toBe(false)
    }
  })

  test('rejects a negative or fractional attention list size', () => {
    expect(decodeSafe(adminAttentionResponseSchema)({ ...quiet, attentionItems: -1 }).success).toBe(
      false
    )
    expect(
      decodeSafe(adminAttentionResponseSchema)({ ...quiet, attentionItems: 1.5 }).success
    ).toBe(false)
  })

  describe('the release items', () => {
    const upToDate = {
      ...populated,
      securityAlerts: 0,
      securityAlertsDetail: '',
      updateAvailable: 0,
      updateAvailableDetail: '',
      releaseStatus: 'up-to-date',
    }
    const alerted = {
      ...upToDate,
      securityAlerts: 1,
      securityAlertsDetail:
        'Sovrium v0.50.0 is affected: GHSA-r7q2-4m8x-9vfc (high), fixed in v0.51.0. Upgrade now: sovrium update',
      releaseStatus: 'security-update',
      attentionItems: 7,
    }

    test('carries a security alert beside the six items, still flat', () => {
      const result = decodeOrThrow(adminAttentionResponseSchema)(alerted)
      expect(result.securityAlerts).toBe(1)
      expect(result.releaseStatus).toBe('security-update')
      expect(result.attentionItems).toBe(7)
      expect(
        Object.values(result).filter((value) => typeof value === 'object' && value !== null)
      ).toEqual([])
    })

    test('stays decodable without any of them: absent means no check has answered', () => {
      const result = decodeOrThrow(adminAttentionResponseSchema)(quiet)
      expect(result.releaseStatus).toBeUndefined()
      expect(result.securityAlerts).toBeUndefined()
      expect(result.updateAvailable).toBeUndefined()
    })

    test('refuses a second pending update, a negative alert count and a fifth status', () => {
      for (const body of [
        { ...upToDate, updateAvailable: 2 },
        { ...upToDate, securityAlerts: -1 },
        { ...upToDate, releaseStatus: 'off' },
      ]) {
        expect(decodeSafe(adminAttentionResponseSchema)(body).success).toBe(false)
      }
    })
  })

  test('the body is FLAT — every value is a scalar or a string, never an object', () => {
    // The consumer binds `$record.<key>`, which cannot reach into a nested
    // object. A nested value would decode and then bind to nothing, rendering
    // an empty strip with no error anywhere. Assert the shape itself, so a
    // later "let us group the cells" refactor fails here rather than silently
    // on the page.
    const result = decodeOrThrow(adminAttentionResponseSchema)(populated)

    const nested = Object.entries(result).filter(
      ([, value]) => typeof value === 'object' && value !== null
    )
    expect(nested).toEqual([])
  })

  describe('`degraded` — present means degraded, and there is exactly one spelling', () => {
    test('is absent on a healthy read', () => {
      const result = decodeOrThrow(adminAttentionResponseSchema)(quiet)
      expect(result.degraded).toBeUndefined()
    })

    test('names the unreadable sources when present', () => {
      const result = decodeOrThrow(adminAttentionResponseSchema)({
        ...quiet,
        degraded: 'connections · invitations',
      })
      expect(result.degraded).toBe('connections · invitations')
    })

    test('rejects the empty string — absence is the ONLY healthy spelling', () => {
      // Two spellings for "nothing is degraded" is how a client comes to read
      // one of them as a third state. The `isMinLength(1)` check is what makes
      // the empty string a decode failure rather than a silent second healthy
      // value.
      const result = decodeSafe(adminAttentionResponseSchema)({ ...quiet, degraded: '' })
      expect(result.success).toBe(false)
    })
  })

  describe('rejections a producer bug would otherwise publish', () => {
    test('rejects a negative count', () => {
      const result = decodeSafe(adminAttentionResponseSchema)({ ...quiet, failedRuns: -1 })
      expect(result.success).toBe(false)
    })

    test('rejects a fractional count', () => {
      const result = decodeSafe(adminAttentionResponseSchema)({ ...quiet, tableFields: 3.5 })
      expect(result.success).toBe(false)
    })

    test('rejects a non-finite count — the 2026-07-25 poisoned-scalar shape', () => {
      // `count(*)` arrives pre-`Number()`d by the driver, so an unusable count
      // reaches a reduce as NaN rather than undefined and `?? 0` does not catch
      // it.
      const result = decodeSafe(adminAttentionResponseSchema)({
        ...quiet,
        recentSubmissions: Number.NaN,
      })
      expect(result.success).toBe(false)
    })

    test('rejects a non-ISO 8601 `since`', () => {
      const result = decodeSafe(adminAttentionResponseSchema)({
        ...quiet,
        since: '2026-09-16 08:14:02',
      })
      expect(result.success).toBe(false)
    })

    test('rejects a missing cell — a dropped key must not decode as absent', () => {
      const { failedRunsDetail: _dropped, ...withoutDetail } = quiet
      const result = decodeSafe(adminAttentionResponseSchema)(withoutDetail)
      expect(result.success).toBe(false)
    })
  })
})
