/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DAY_MS } from '../time/durations'
import type { ReleaseStatus } from './release-status'

/**
 * What the release checks of one engine version leave standing: which answer
 * replaces the one before it, and what a server knows from the file it kept.
 *
 * A FAILED CHECK NEVER ERASES BAD NEWS. An advisory that covers a version keeps
 * covering it, and a newer release stays newer, whether or not today's check
 * could be made. Good news does expire with the check that failed to repeat it.
 */

/** What a release check found, when, and whether a later check failed. */
export interface ReleaseFinding {
  readonly status: ReleaseStatus
  /** When the check that found it was made (epoch milliseconds). */
  readonly checkedAt: number
  /**
   * When the last check failed, while this earlier finding stands (epoch
   * milliseconds, always after `checkedAt`). Absent when the last check is the
   * one that found this.
   */
  readonly checkFailedAt?: number
}

/** Whether a check made at `checkedAt` is under a day old. A time after `now` never is. */
export const isWithinTheDay = (checkedAt: number | undefined, now: number): boolean =>
  checkedAt !== undefined && checkedAt <= now && now - checkedAt < DAY_MS

/** Whether a finding outlives a check that fails: a security alert and an update do. */
export const outlivesFailure = ({ status }: ReleaseFinding): boolean =>
  status.level === 'security-update' || status.level === 'update-available'

/** A finding as a last check made at `lastCheckAt`, which did not replace it, leaves it. */
const leftBy = (lastCheckAt: number, { status, checkedAt }: ReleaseFinding): ReleaseFinding =>
  lastCheckAt > checkedAt
    ? { status, checkedAt, checkFailedAt: lastCheckAt }
    : { status, checkedAt }

/**
 * Whether `status` answers what `earlier` left open. An alert asks for both
 * reads: a newer release named without the advisories says nothing about the
 * one already known. An update asks for the newest release alone.
 */
const answers = (earlier: ReleaseStatus, status: ReleaseStatus): boolean => {
  if (status.level === 'unknown') return false
  if (earlier.level !== 'security-update') return true
  return status.level !== 'update-available' || status.advisoriesUnread === undefined
}

/**
 * What stands once `check` has been made: the check itself, or the earlier
 * finding, whole and dated as it was, when the check could not answer it. A
 * finding about another engine version never stands.
 */
export const findingAfter = (
  earlier: ReleaseFinding | undefined,
  check: ReleaseFinding
): ReleaseFinding =>
  earlier === undefined ||
  earlier.status.current !== check.status.current ||
  !outlivesFailure(earlier) ||
  answers(earlier.status, check.status)
    ? check
    : leftBy(check.checkedAt, earlier)

/**
 * What a server knows at `now` from a finding it kept: an alert or an update
 * however old, with the last check's time when that one did not answer; up to
 * date and unknown only within the day, and only from the last check itself.
 */
export const keptFindingAt = (
  finding: ReleaseFinding,
  lastCheckAt: number | undefined,
  now: number
): ReleaseFinding | undefined => {
  if (outlivesFailure(finding)) return leftBy(lastCheckAt ?? finding.checkedAt, finding)
  return lastCheckAt === finding.checkedAt && isWithinTheDay(lastCheckAt, now) ? finding : undefined
}
