/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReleaseReadFailure } from '@/domain/kernel/identity/release-status'
import type { CliFailure } from '@/infrastructure/logging/cli-output'

/**
 * Why a read of the API host gave no answer, in words, twice over: the
 * refusal `sovrium update` prints ({@link lookupFailure}), and the reason the
 * release status gives ({@link readFailureReason}). Both say the same facts —
 * a spent quota and when it refills, the status an answer came with, its
 * content type — through the same phrases, worded for their sentence. The
 * reads themselves are `@/infrastructure/egress/release-status-reads`.
 */

/** An epoch second as local `HH:MM`, 24-hour (hand-rolled: ICU may render midnight `24:00`). */
export const formatResetClock = (epochSeconds: number): string => {
  const date = new Date(epochSeconds * 1000)
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, '0')).join(':')
}

/** `, <lead> HH:MM` when GitHub said when the quota refills, else nothing. */
const resetClause = (reset: number | undefined, lead: string): string =>
  reset === undefined ? '' : `, ${lead} ${formatResetClock(reset)}`

/** What the API host answered, when it answered with a refusal or an unreadable body. */
const answeredPhrase = (
  failure: Extract<ReleaseReadFailure, { readonly kind: 'http' | 'unreadable' }>
): string =>
  failure.kind === 'http'
    ? `answered HTTP ${failure.status}`
    : `answered HTTP ${failure.status} with an unreadable reply (content type ${failure.contentType})`

const RELEASES_PAGE = '  https://github.com/sovrium/sovrium/releases'

/** Why the newest release could not be found, worded for `printFailure`. */
export const lookupFailure = (lookup: ReleaseReadFailure): CliFailure => {
  if (lookup.kind === 'rate-limited') {
    return {
      headline: `GitHub API rate limit reached${resetClause(lookup.reset, 'resets at')}. Nothing was replaced.`,
      guidance:
        'Set GITHUB_TOKEN (or GH_TOKEN) to a GitHub token to lift the anonymous limit,\n' +
        `  or download the release directly from\n${RELEASES_PAGE}`,
    }
  }
  if (lookup.kind === 'http') {
    return {
      headline: `The GitHub releases API ${answeredPhrase(lookup)}. Nothing was replaced.`,
      guidance: `Retry later, or download the release directly from\n${RELEASES_PAGE}`,
    }
  }
  if (lookup.kind === 'unreadable') {
    return {
      headline: `The GitHub releases API ${answeredPhrase(lookup)}. Nothing was replaced.`,
      guidance:
        'A proxy or a network sign-in page may be answering in its place. Sign in to the network\n' +
        `  or check the proxy, or download the release directly from\n${RELEASES_PAGE}`,
    }
  }
  return {
    headline: 'Could not reach the GitHub releases API. Nothing was replaced.',
    guidance: `Check your network, or download the release directly from\n${RELEASES_PAGE}`,
  }
}

/** Why a read gave no answer, as the end of a sentence of the release status. */
export const readFailureReason = (failure: ReleaseReadFailure): string => {
  if (failure.kind === 'rate-limited') {
    return `the GitHub API rate limit is reached${resetClause(failure.reset, 'it resets at')} (set GITHUB_TOKEN to lift it)`
  }
  if (failure.kind === 'network') return 'the API could not be reached'
  return `the API ${answeredPhrase(failure)}`
}
