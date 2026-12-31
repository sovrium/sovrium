/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a host × dataset that failed part-way leaves behind. Pure.
 *
 * ## Only what failed is marked
 *
 * An explore click can time out AFTER every shot was taken, and rewriting
 * every pending shot as not captured would deny PNGs that are on disk. So a
 * failure degrades only the shots that have NO record written by this run and
 * NO complete record from an earlier one — {@link jobsToDegrade} — and the
 * reason names the STAGE that failed, so "the boot failed" and "explore failed
 * after every shot landed" are two different lines.
 */

import type { ShotJob } from './matrix'

/** Where a host × dataset was when it failed, in the order the run goes through them. */
export type CaptureStage =
  'boot' | 'sign-in' | 'catalogue' | 'prepass' | 'setup' | 'cells' | 'explore'

/** The not-captured reason of a shot its host never reached, naming the stage that failed. */
export const hostFailureReason = (stage: CaptureStage, message: string): string =>
  `host did not capture (failed at ${stage}): ${message.split('\n')[0] ?? ''}`

/**
 * The pending shots a failure marks not captured: those this run wrote no
 * record for (any outcome — captured, invalid, not applicable, degraded) and
 * that hold no complete record from before (`isDone`, the resume test). A
 * complete record is never overwritten by a failure that happened elsewhere.
 */
export const jobsToDegrade = (
  pending: readonly ShotJob[],
  recordedThisRun: ReadonlySet<string>,
  isDone: (job: ShotJob) => boolean
): readonly ShotJob[] => pending.filter((job) => !recordedThisRun.has(job.id) && !isDone(job))
