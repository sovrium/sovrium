/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answeredPhrase, resetClause } from '@/domain/kernel/identity/release-read-failure'
import type { ReleaseReadFailure } from '@/domain/kernel/identity/release-status'
import type { CliFailure } from '@/infrastructure/logging/cli-output'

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
