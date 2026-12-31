/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  NETWORK_DISABLED_REASON,
  readFailureReason,
} from '@/domain/kernel/identity/release-read-failure'
import {
  advisoriesCompared,
  type ReleaseReadFailure,
  type ReleaseStatus,
} from '@/domain/kernel/identity/release-status'
import type { ReleaseStatusAnswer } from '@/infrastructure/egress/release-status-reads'

/**
 * The document `sovrium update --check --json` prints, built from a release
 * status and what it was computed from. Pure: no read, no write, no clock.
 */

/** One published advisory covering the running version. */
export interface ReleaseStatusDocumentAdvisory {
  readonly id: string
  readonly severity: string
  readonly summary: string
  readonly url: string
  /** The first release that fixes it; `null` while none does. */
  readonly fixedIn: string | null
  /** Whether installing `latest` ends the exposure. */
  readonly fixedByLatest: boolean
}

/** The read that gave no answer, and why, in English for a log. */
export interface ReleaseStatusDocumentFailure {
  readonly read: 'latest' | 'advisories' | 'network'
  readonly message: string
}

/**
 * The `--json` document: exactly these seven keys, every one always present.
 * `schemaVersion` moves only when a key is removed or changes meaning.
 */
export interface ReleaseStatusDocument {
  readonly format: 'sovrium-release-status'
  readonly schemaVersion: 1
  readonly status: ReleaseStatus['level']
  readonly current: string
  /** The version compared with; `null` when it could not be established. */
  readonly latest: string | null
  /** `[]` when they were read and none applies, `null` when they were not established. */
  readonly advisories: readonly ReleaseStatusDocumentAdvisory[] | null
  readonly failure: ReleaseStatusDocumentFailure | null
}

/** The advisories a status established, or `null`: a check that failed is never good news. */
const advisoriesOf = ({
  status,
  listed,
}: ReleaseStatusAnswer): readonly ReleaseStatusDocumentAdvisory[] | null => {
  if (status.level === 'unknown') return null
  if (status.level === 'update-available' && status.advisoriesUnread !== undefined) return null
  if (status.level !== 'security-update') return []
  return advisoriesCompared(listed, status).map((advisory) => ({
    id: advisory.id,
    severity: advisory.severity,
    summary: advisory.summary,
    url: advisory.url,
    fixedIn: advisory.fixedIn ?? null,
    fixedByLatest: advisory.fixedByLatest,
  }))
}

const failedRead = (
  read: 'latest' | 'advisories',
  failure: ReleaseReadFailure
): ReleaseStatusDocumentFailure => ({ read, message: readFailureReason(failure) })

/** What a status could not read, or `null` when every read it needed was made. */
const failureOf = (status: ReleaseStatus): ReleaseStatusDocumentFailure | null => {
  if (status.level === 'update-available' && status.advisoriesUnread !== undefined) {
    return failedRead('advisories', status.advisoriesUnread)
  }
  if (status.level !== 'unknown') return null
  const { cause } = status
  if (cause.kind === 'network-disabled') {
    return { read: 'network', message: NETWORK_DISABLED_REASON }
  }
  return failedRead(cause.kind === 'latest-unread' ? 'latest' : 'advisories', cause.failure)
}

/** The `--json` document for a release status and what it was computed from. */
export const buildReleaseStatusDocument = (answer: ReleaseStatusAnswer): ReleaseStatusDocument => ({
  format: 'sovrium-release-status',
  schemaVersion: 1,
  status: answer.status.level,
  current: answer.status.current,
  latest: answer.latest ?? null,
  advisories: advisoriesOf(answer),
  failure: failureOf(answer.status),
})

/** The `--json` output: the document and a trailing newline, nothing else. */
export const renderReleaseStatusJson = (answer: ReleaseStatusAnswer): string =>
  `${JSON.stringify(buildReleaseStatusDocument(answer), null, 2)}\n`
