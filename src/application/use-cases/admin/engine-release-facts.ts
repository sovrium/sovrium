/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the release checks found, as the admin reads carry it.
 *
 * One projection for the instance read and the weekly summary, so the two
 * cannot disagree; the attention list words the finding itself
 * (`attention-release.ts`). The rule it holds: what was not read
 * is ABSENT, never filled in. An empty advisory list says the advisories were
 * read and none covers this version; no list says they were not. A finding a
 * later check failed to renew keeps its own date, and the failure has another.
 */

import { Effect } from 'effect'
import { EngineReleases } from '@/application/ports/services/engine-releases'
import { wholeAppIsWithheld } from '@/application/use-cases/admin/whole-app-read'
import {
  gravestFirst,
  type ReleaseAdvisory,
  type ReleaseStatus,
} from '@/domain/kernel/identity/release-status'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { ReleaseFinding } from '@/domain/kernel/identity/release-finding'
import type {
  InstanceFactsResponse,
  ReleaseSecurityAdvisory,
} from '@/domain/models/api/admin/instance/instance'
import type { WeeklyDigest } from '@/domain/models/api/admin/notifications/weekly-digest'

/** The engine and its releases, as the instance read adds them to its facts. */
export type InstanceReleaseFacts = Pick<
  InstanceFactsResponse,
  | 'engineVersion'
  | 'releaseStatus'
  | 'releaseCheckedAt'
  | 'releaseCheckFailedAt'
  | 'latestVersion'
  | 'securityAdvisories'
>

const publishedAdvisory = (advisory: ReleaseAdvisory): ReleaseSecurityAdvisory => ({
  id: advisory.id,
  severity: advisory.severity,
  summary: advisory.summary,
  url: advisory.url,
  fixedIn: advisory.fixedIn ?? null,
})

/** The advisories covering the running version, gravest first, or undefined when they were not read. */
const advisoriesOf = (status: ReleaseStatus): readonly ReleaseSecurityAdvisory[] | undefined => {
  if (status.level === 'security-update') {
    return gravestFirst(status.advisories).map(publishedAdvisory)
  }
  const read =
    status.level === 'up-to-date' ||
    (status.level === 'update-available' && status.advisoriesUnread === undefined)
  return read ? [] : undefined
}

/** An epoch instant as the reads carry it. */
const isoOf = (at: number): string => new Date(at).toISOString()

/** The release facts of one finding, or none at all when no check has answered. */
export const releaseFactsOf = (
  finding: ReleaseFinding | undefined
): Omit<InstanceReleaseFacts, 'engineVersion'> => {
  if (finding === undefined) return {}
  const { status, checkedAt, checkFailedAt } = finding
  const securityAdvisories = advisoriesOf(status)
  return {
    releaseStatus: status.level,
    releaseCheckedAt: isoOf(checkedAt),
    ...(checkFailedAt === undefined ? {} : { releaseCheckFailedAt: isoOf(checkFailedAt) }),
    ...(status.level === 'unknown' ? {} : { latestVersion: status.latest }),
    ...(securityAdvisories === undefined ? {} : { securityAdvisories }),
  }
}

/**
 * The engine's version, always, and what the release checks found, when one
 * answered. A key naming one organisation is given the version alone, as if
 * none had: an upgrade is the operator's to make, not that organisation's.
 */
export const readInstanceReleaseFacts: Effect.Effect<
  InstanceReleaseFacts,
  never,
  EngineReleases | OrganizationBoundary
> = Effect.gen(function* () {
  const { engineVersion, lastFinding } = yield* EngineReleases
  if (yield* wholeAppIsWithheld) return { engineVersion }
  return { engineVersion, ...releaseFactsOf(yield* lastFinding) }
}).pipe(Effect.withSpan('admin.read-instance-release-facts'))

/**
 * The same facts as the weekly summary stores them: identifiers, severities and
 * versions, never an advisory's free text. A stored document has no "absent",
 * so what was not read is null.
 */
export const digestReleaseOf = (
  finding: ReleaseFinding | undefined
): WeeklyDigest['system']['release'] => {
  const facts = releaseFactsOf(finding)
  if (facts.releaseStatus === undefined || facts.releaseCheckedAt === undefined) return undefined
  return {
    status: facts.releaseStatus,
    checkedAt: facts.releaseCheckedAt,
    ...(facts.releaseCheckFailedAt === undefined
      ? {}
      : { checkFailedAt: facts.releaseCheckFailedAt }),
    latestVersion: facts.latestVersion ?? null,
    securityAdvisories:
      facts.securityAdvisories?.map(({ id, severity, fixedIn }) => ({ id, severity, fixedIn })) ??
      null,
  }
}
