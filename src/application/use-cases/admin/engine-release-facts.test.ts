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
import { digestReleaseOf, readInstanceReleaseFacts, releaseFactsOf } from './engine-release-facts'
import type { ReleaseStatus } from '@/domain/kernel/identity/release-status'

const CHECKED_AT = Date.UTC(2026, 11, 22, 9, 30)
const at = (status: ReleaseStatus) => ({ checkedAt: CHECKED_AT, status })
const update = { level: 'update-available', current: '0.50.0', latest: '0.51.0' } as const

const advisory = (id: string, severity: string, fixedIn: string | undefined) => ({
  id,
  severity,
  summary: 'Session cookie accepted after sign-out',
  url: `https://github.com/sovrium/sovrium/security/advisories/${id}`,
  fixedIn,
})

describe('releaseFactsOf', () => {
  test('no check answered: no key at all', () => {
    expect(releaseFactsOf(undefined)).toEqual({})
    expect(digestReleaseOf(undefined)).toBeUndefined()
  })

  test('advisories read and none covering is an empty list; not read is no list', () => {
    expect(releaseFactsOf(at(update))).toEqual({
      releaseStatus: 'update-available',
      releaseCheckedAt: '2026-12-22T09:30:00.000Z',
      latestVersion: '0.51.0',
      securityAdvisories: [],
    })
    const unread = releaseFactsOf(at({ ...update, advisoriesUnread: { kind: 'network' } }))
    expect('securityAdvisories' in unread).toBe(false)
  })

  test('an unknown status leaves out what it could not read, and never says why', () => {
    const facts = releaseFactsOf(
      at({
        level: 'unknown',
        current: '0.50.0',
        cause: { kind: 'latest-unread', failure: { kind: 'http', status: 502 } },
      })
    )
    expect(facts).toEqual({
      releaseStatus: 'unknown',
      releaseCheckedAt: '2026-12-22T09:30:00.000Z',
    })
  })

  test('covering advisories come gravest first, unfixed ones with a null; the summary stores no prose', () => {
    const check = at({
      level: 'security-update',
      current: '0.50.0',
      latest: '0.51.0',
      advisories: [
        advisory('GHSA-r7q2-4m8x-9vfc', 'low', '0.51.0'),
        advisory('GHSA-m3x7-w9rq-c2jh', 'high', undefined),
      ],
    })
    expect(
      releaseFactsOf(check).securityAdvisories?.map(({ id, fixedIn }) => [id, fixedIn])
    ).toEqual([
      ['GHSA-m3x7-w9rq-c2jh', null],
      ['GHSA-r7q2-4m8x-9vfc', '0.51.0'],
    ])
    expect(digestReleaseOf(check)).toEqual({
      status: 'security-update',
      checkedAt: '2026-12-22T09:30:00.000Z',
      latestVersion: '0.51.0',
      securityAdvisories: [
        { id: 'GHSA-m3x7-w9rq-c2jh', severity: 'high', fixedIn: null },
        { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'low', fixedIn: '0.51.0' },
      ],
    })
  })

  test('a later failed check has its own instant, beside facts dated from the earlier one', () => {
    const standing = { ...at(update), checkFailedAt: CHECKED_AT + 24 * 60 * 60 * 1000 }
    expect(releaseFactsOf(standing)).toEqual({
      ...releaseFactsOf(at(update)),
      releaseCheckFailedAt: '2026-12-23T09:30:00.000Z',
    })
    expect(digestReleaseOf(standing)).toMatchObject({
      checkedAt: '2026-12-22T09:30:00.000Z',
      checkFailedAt: '2026-12-23T09:30:00.000Z',
    })
    const own = digestReleaseOf(at(update))
    expect(own !== undefined && 'checkFailedAt' in own).toBe(false)
  })
})

const app = { auth: { organizations: {} } }

/** The facts as a server whose last check failed after finding an update gives them to a caller of `reach`. */
const readAs = (reach: OrganizationReach) =>
  Effect.runSync(
    readInstanceReleaseFacts.pipe(
      Effect.provideService(EngineReleases, {
        engineVersion: '0.50.0',
        upgradeCommand: 'sovrium update',
        lastFinding: Effect.succeed({ ...at(update), checkFailedAt: CHECKED_AT + 1000 }),
        checkWhenDue: Effect.die(new Error('a read never checks')),
      }),
      withinReach(reach)
    )
  )

describe('readInstanceReleaseFacts', () => {
  test('gives the version, and what the last check found', () => {
    const whole = {
      engineVersion: '0.50.0',
      releaseStatus: 'update-available',
      releaseCheckedAt: '2026-12-22T09:30:00.000Z',
      releaseCheckFailedAt: '2026-12-22T09:30:01.000Z',
      latestVersion: '0.51.0',
      securityAdvisories: [],
    } as const
    expect(readAs(NEUTRAL_REACH)).toEqual(whole)
    expect(readAs(reachOfStaff(app))).toEqual(whole)
  })

  test('gives a caller held to one organisation, or to none, the version alone', () => {
    for (const reach of [reachOfOrganization(app, { id: 'org-a' }), reachOfNobody(app)]) {
      expect(Object.entries(readAs(reach))).toEqual([['engineVersion', '0.50.0']])
    }
  })
})
