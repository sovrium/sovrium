/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one way a BREAKING commit may leave the public changelog: a later
 * breaking commit in the SAME release window restates the same change, and
 * that later line publishes.
 *
 * `filterProductCommits` refuses to exclude a breaking commit, because a
 * breaking change is the one thing a user must be told about. A breaking
 * change that is re-worded inside its window (the behaviour narrowed or
 * corrected before any tag carried it) would otherwise publish TWICE, and the
 * earlier line describes behaviour no release ships. The user is still told
 * what broke, by the successor, so the invariant holds as long as the
 * successor really publishes. That is what this module checks mechanically,
 * rather than trusting the row's prose:
 *
 * - the row names its successor in `supersededBy`, a full SHA other than its own;
 * - the successor is in the same commit list (the same release window);
 * - the successor is breaking, touched a product path, and is not excluded.
 *
 * Any miss leaves the refusal in place, in the safe direction.
 */

import type { PublicChangelogExclusion } from './public-changelog-exclusions'

/** A full git object name: 40 lowercase hex characters. */
const FULL_SHA = /^[0-9a-f]{40}$/

/** The shortest abbreviation `git log --format=%h` emits. */
const ABBREVIATION_MIN_LENGTH = 7

/** The commit facts this check reads (a subset of `ParsedCommit`). */
interface CommitFacts {
  readonly hash: string
  readonly breaking: boolean
}

/** Whether the abbreviated `hash` names the full `sha`. */
function names(hash: string, sha: string): boolean {
  return hash.length >= ABBREVIATION_MIN_LENGTH && sha.startsWith(hash)
}

/**
 * The shape problem of a row's `supersededBy`, or `undefined` when it is
 * absent or well-formed. Called from `validatePublicChangelogExclusions`.
 */
export function supersededByProblem(entry: PublicChangelogExclusion): string | undefined {
  if (entry.supersededBy === undefined) return undefined
  if (!FULL_SHA.test(entry.supersededBy)) {
    return `Public changelog exclusion ${entry.sha} names a successor "${entry.supersededBy}" that is not a full 40-character lowercase SHA.`
  }
  if (entry.supersededBy === entry.sha) {
    return `Public changelog exclusion ${entry.sha} names itself as its own successor.`
  }
  return undefined
}

/**
 * Whether the breaking commit `hash` may be excluded: its row names a
 * successor that is breaking, publishes from this same commit list, and is not
 * itself excluded.
 */
export function hasPublicBreakingSuccessor(
  hash: string,
  commits: readonly CommitFacts[],
  exclusions: readonly PublicChangelogExclusion[],
  touchesProduct: (hash: string) => boolean
): boolean {
  const successor = exclusions.find((entry) => names(hash, entry.sha))?.supersededBy
  if (successor === undefined) return false
  return commits.some(
    (c) =>
      c.breaking &&
      names(c.hash, successor) &&
      touchesProduct(c.hash) &&
      !exclusions.some((entry) => names(c.hash, entry.sha))
  )
}
