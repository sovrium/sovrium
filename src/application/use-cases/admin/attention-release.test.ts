/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { EngineReleases } from '@/application/ports/services/engine-releases'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { releaseAttention, releaseAttentionOf } from './attention-release'
import type { ReleaseFinding } from '@/domain/kernel/identity/release-finding'
import type { ReleaseAdvisory, ReleaseStatus } from '@/domain/kernel/identity/release-status'

const advisory = (id: string, severity: string, fixedIn: string | undefined): ReleaseAdvisory => ({
  id,
  severity,
  summary: 'Session cookie accepted after sign-out',
  url: `https://github.com/sovrium/sovrium/security/advisories/${id}`,
  fixedIn,
})

const security = (latest: string, ...advisories: readonly ReleaseAdvisory[]): ReleaseStatus => ({
  level: 'security-update',
  current: '0.50.0',
  latest,
  advisories,
})

/** What a check made at 9:30 found, and when a later one failed, if one did. */
const found = (status: ReleaseStatus, checkFailedAt?: number): ReleaseFinding => ({
  status,
  checkedAt: Date.UTC(2026, 11, 22, 9, 30),
  ...(checkFailedAt === undefined ? {} : { checkFailedAt }),
})

const detail = (
  status: ReleaseStatus,
  language: 'en' | 'fr' = 'en',
  checkFailedAt?: number
): string => {
  const { securityAlertsDetail, updateAvailableDetail } = releaseAttentionOf(
    found(status, checkFailedAt),
    'sovrium update',
    language
  )
  return `${securityAlertsDetail}${updateAvailableDetail}`
}

describe('releaseAttentionOf', () => {
  const five = [
    advisory('GHSA-2f5c-7jqw-m8x3', 'low', '0.51.0'),
    advisory('GHSA-9hv4-c6rp-q2w7', 'medium', undefined),
    advisory('GHSA-r7q2-4m8x-9vfc', 'high', '0.51.0'),
    advisory('GHSA-4gx8-w3mj-f9cr', 'critical', '0.51.0'),
    advisory('GHSA-c7qm-5vx2-h6jf', 'low', '0.51.0'),
  ]

  test('five advisories: the count is whole, the three gravest are named, the rest counted', () => {
    const status = security('0.51.0', ...five)
    expect(releaseAttentionOf(found(status), 'sovrium update', 'en')).toMatchObject({
      releaseStatus: 'security-update',
      securityAlerts: 5,
      updateAvailable: 0,
      updateAvailableDetail: '',
    })
    expect(detail(status)).toBe(
      'Sovrium v0.50.0 is affected: GHSA-4gx8-w3mj-f9cr (critical), fixed in v0.51.0 · ' +
        'GHSA-r7q2-4m8x-9vfc (high), fixed in v0.51.0 · ' +
        'GHSA-9hv4-c6rp-q2w7 (medium), no fixed release yet and 2 more. Upgrade now: sovrium update'
    )
    expect(detail(status, 'fr')).toBe(
      'Sovrium v0.50.0 est touché : GHSA-4gx8-w3mj-f9cr (critique), corrigée dans la version 0.51.0 · ' +
        'GHSA-r7q2-4m8x-9vfc (élevée), corrigée dans la version 0.51.0 · ' +
        'GHSA-9hv4-c6rp-q2w7 (moyenne), pas encore de version corrigée et 2 autres. ' +
        'Mets à jour maintenant : sovrium update'
    )
  })

  test('one advisory past the third is counted in the singular', () => {
    expect(detail(security('0.51.0', ...five.slice(0, 4)), 'fr')).toContain('et 1 autre. ')
    expect(detail(security('0.51.0', ...five.slice(0, 3)))).not.toContain('more')
  })

  test('when no release fixes any, the sentence ends there, newer release or not', () => {
    const unfixed = advisory('GHSA-m3x7-w9rq-c2jh', 'high', undefined)
    for (const latest of ['0.50.0', '0.51.0']) {
      expect(detail(security(latest, unfixed))).toBe(
        'Sovrium v0.50.0 is affected: GHSA-m3x7-w9rq-c2jh (high), no fixed release yet.'
      )
    }
  })

  test('an update names both versions, and says when the advisories were not read', () => {
    const update = { level: 'update-available', current: '0.50.0', latest: '0.51.0' } as const
    expect(detail(update)).toBe(
      'Sovrium v0.51.0 is out, you run v0.50.0. To upgrade: sovrium update'
    )
    expect(detail({ ...update, advisoriesUnread: { kind: 'network' } })).toBe(
      'Sovrium v0.51.0 is out, you run v0.50.0. Security advisories could not be checked. To upgrade: sovrium update'
    )
  })

  test('when the last check failed, the sentence says so last, before the command if there is one', () => {
    const failedAt = Date.UTC(2026, 11, 23, 9, 30)
    const update = {
      level: 'update-available',
      current: '0.50.0',
      latest: '0.51.0',
      advisoriesUnread: { kind: 'network' },
    } as const
    expect(detail(update, 'en', failedAt)).toBe(
      'Sovrium v0.51.0 is out, you run v0.50.0. Security advisories could not be checked. ' +
        'The last check failed, so this comes from an earlier one. To upgrade: sovrium update'
    )
    const unfixed = security('0.50.0', advisory('GHSA-m3x7-w9rq-c2jh', 'high', undefined))
    expect(detail(unfixed, 'en', failedAt)).toEndWith(
      'no fixed release yet. The last check failed, so this comes from an earlier one.'
    )
    const fixed = security('0.51.0', advisory('GHSA-r7q2-4m8x-9vfc', 'high', '0.51.0'))
    expect(detail(fixed, 'fr', failedAt)).toEndWith(
      'La dernière vérification a échoué : ceci vient d’une vérification précédente. ' +
        'Mets à jour maintenant : sovrium update'
    )
  })

  test('up to date and unknown carry their word and no item', () => {
    const statuses: readonly ReleaseStatus[] = [
      { level: 'up-to-date', current: '0.50.0', latest: '0.50.0' },
      {
        level: 'unknown',
        current: '0.50.0',
        cause: { kind: 'latest-unread', failure: { kind: 'http', status: 502 } },
      },
    ]
    for (const status of statuses) {
      expect(releaseAttentionOf(found(status), 'sovrium update', 'en')).toEqual({
        releaseStatus: status.level,
        securityAlerts: 0,
        securityAlertsDetail: '',
        updateAvailable: 0,
        updateAvailableDetail: '',
      })
    }
  })
})

/** The five keys as a server whose last check is `last` answers them, to a caller of `reach`. */
const read = (last: ReleaseFinding | undefined, reach: OrganizationReach = NEUTRAL_REACH) =>
  Effect.runSync(
    releaseAttention('en').pipe(
      Effect.provideService(EngineReleases, {
        engineVersion: '0.50.0',
        upgradeCommand: 'docker pull ghcr.io/sovrium/sovrium:latest',
        lastFinding: Effect.succeed(last),
        checkWhenDue: Effect.die(new Error('a read never checks')),
      }),
      withinReach(reach)
    )
  )

describe('releaseAttention', () => {
  test('says nothing at all until a check has answered', () => {
    expect(read(undefined)).toBeUndefined()
  })

  test('ends with the command of this install', () => {
    const status = { level: 'update-available', current: '0.50.0', latest: '0.51.0' } as const
    expect(read({ checkedAt: 0, status })?.updateAvailableDetail).toEndWith(
      'To upgrade: docker pull ghcr.io/sovrium/sovrium:latest'
    )
  })

  test('a caller held to one organisation, or to none, is told nothing; staff are', () => {
    const app = { auth: { organizations: {} } }
    const alert = found(security('0.51.0', advisory('GHSA-r7q2-4m8x-9vfc', 'high', '0.51.0')))
    expect(read(alert, reachOfOrganization(app, { id: 'org-a' }))).toBeUndefined()
    expect(read(alert, reachOfNobody(app))).toBeUndefined()
    expect(read(alert, reachOfStaff(app))?.securityAlerts).toBe(1)
  })
})
