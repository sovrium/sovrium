/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReleaseReadFailure } from './release-status'

/**
 * Why a read of the API host gave no answer, in words: a spent quota and when
 * it refills, the status an answer came with, its content type. The release
 * status ends a sentence with {@link readFailureReason}; the refusal `sovrium
 * update` prints builds its own from the same phrases.
 */

/** An epoch second as local `HH:MM`, 24-hour (hand-rolled: ICU may render midnight `24:00`). */
export const formatResetClock = (epochSeconds: number): string => {
  const date = new Date(epochSeconds * 1000)
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':')
}

/** `, <lead> HH:MM` when GitHub said when the quota refills, else nothing. */
export const resetClause = (reset: number | undefined, lead: string): string =>
  reset === undefined ? '' : `, ${lead} ${formatResetClock(reset)}`

/** What the API host answered, when it answered with a refusal or an unreadable body. */
export const answeredPhrase = (
  failure: Extract<ReleaseReadFailure, { readonly kind: 'http' | 'unreadable' }>
): string =>
  failure.kind === 'http'
    ? `answered HTTP ${failure.status}`
    : `answered HTTP ${failure.status} with an unreadable reply (content type ${failure.contentType})`

/** Why nothing was asked at all, as the end of a sentence of the release status. */
export const NETWORK_DISABLED_REASON = 'network access is disabled'

/** Why a read gave no answer, as the end of a sentence of the release status. */
export const readFailureReason = (failure: ReleaseReadFailure): string => {
  if (failure.kind === 'rate-limited') {
    return `the GitHub API rate limit is reached${resetClause(failure.reset, 'it resets at')} (set GITHUB_TOKEN to lift it)`
  }
  if (failure.kind === 'network') return 'the API could not be reached'
  return `the API ${answeredPhrase(failure)}`
}
