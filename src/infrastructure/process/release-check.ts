/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The release check a server makes in the background, and its notice.
 *
 * - Runs when `SOVRIUM_UPDATE_CHECK` says so (see `resolveUpdateCheck`), for
 *   the installs `checksForReleases` names; nothing waits on it.
 * - At most once every 24 hours, and every check counts: an update found, an
 *   install up to date, a failed read. What stands after it (`findingAfter`: a
 *   failed check never erases an alert or an update) is held in the server's
 *   memory, where the console and the weekly summary read it, and kept with
 *   the check's time under the user's home (`kept-release-check.ts`).
 * - A start reads that file before anything reports the status
 *   ({@link recallKeptRelease}), so it knows a kept alert at once, and a start
 *   inside the day asks nothing.
 * - The notice goes to stderr, on _update available_ and _security update_
 *   only: once after a start, then again only when its text changes. A failed
 *   check prints nothing.
 */

import { checksForReleases, type InstallMethod } from '@/domain/kernel/identity/install-method'
import {
  findingAfter,
  isWithinTheDay,
  keptFindingAt,
  outlivesFailure,
  type ReleaseFinding,
} from '@/domain/kernel/identity/release-finding'
import { releaseNoticeText } from '@/domain/kernel/identity/release-status-lines'
import { resolveUpdateCheck } from '@/domain/models/process-env/update-check'
import { readReleaseStatus } from '@/infrastructure/egress/release-status-reads'
import { bestEffort } from '@/infrastructure/logging/best-effort'
import { logDebug } from '@/infrastructure/logging/logger'
import { compiledBuildStamp, isDevStamp } from './build-stamp'
import { detectInstallMethod } from './install-method'
import { keepReleaseCheck, keptReleaseCheckFile, readKeptReleaseCheck } from './kept-release-check'
import type { ReleaseStatus } from '@/domain/kernel/identity/release-status'

type Env = Readonly<Record<string, string | undefined>>

/**
 * What one server remembers of its release checks. A `--watch` restart hands
 * it to the server it boots (`server-state.ts`), so a saved config neither
 * asks again nor repeats the notice, whether or not a home could be written.
 */
export interface ReleaseCheckMemory {
  /** When this server last made a check, answered or not (epoch milliseconds). */
  askedAt: number | undefined
  /** What stands: found by the last check, or by an earlier one when that failed. */
  finding: ReleaseFinding | undefined
  /** The notice last printed. */
  printed: string | undefined
  /** The check now running, which a second caller waits on instead of asking too. */
  running: Promise<void> | undefined
}

/** The memory a server starts with. */
export const makeReleaseCheckMemory = (): ReleaseCheckMemory => ({
  askedAt: undefined,
  finding: undefined,
  printed: undefined,
  running: undefined,
})

/** What the check reads and writes, each replaceable by a test. */
export interface ReleaseCheckSeams {
  readonly env: Env
  /** Where the last check is kept; may throw where the user has no home. */
  readonly checkFile: () => string
  readonly now: () => number
  /** Where the notice goes; stderr by default. */
  readonly write: (text: string) => void
  readonly installMethod: InstallMethod
  /**
   * Whether this is a development build, which skips the check unless told
   * `on`. Asked only under `auto`.
   */
  readonly isDevBuild: () => boolean
  readonly readStatus: (current: string, env: Env) => Promise<ReleaseStatus>
}

/**
 * Whether this run is a development build, without spawning anything: a
 * compiled binary says so in its stamp, and a run from source is one. Asking
 * `git` (as `getBuildStamp` does from source) would block the start on a
 * synchronous child process; and a source checkout is where `auto` is meant
 * to stay quiet.
 */
const isDevBuildRun = (): boolean => {
  const stamp = compiledBuildStamp()
  return stamp === undefined || isDevStamp(stamp)
}

/** The production seams for a server running with `env`. */
export const releaseCheckSeams = (env: Env): ReleaseCheckSeams => ({
  env,
  checkFile: keptReleaseCheckFile,
  now: Date.now,
  write: (text) => void process.stderr.write(text),
  installMethod: detectInstallMethod(),
  isDevBuild: isDevBuildRun,
  readStatus: readReleaseStatus,
})

/** Whether this server checks at all: an install that can act on the answer, and the switch. */
export const releaseChecksRun = (
  seams: Pick<ReleaseCheckSeams, 'env' | 'installMethod' | 'isDevBuild'>
): boolean =>
  checksForReleases(seams.installMethod) &&
  resolveUpdateCheck(seams.env, { isDevBuild: seams.isDevBuild })

const attempt = (label: string) =>
  bestEffort(label, {}, (message, cause) =>
    logDebug(message, { cause: cause instanceof Error ? cause.message : String(cause) })
  )

/** Print the notice of what stands, when it says something this server has not printed. */
const announce = (memory: ReleaseCheckMemory, seams: ReleaseCheckSeams): void => {
  if (memory.finding === undefined) return
  const notice = releaseNoticeText(memory.finding.status, seams.installMethod)
  if (notice === undefined || notice === memory.printed) return
  memory.printed = notice
  seams.write(notice)
}

/** Keep a check for the next start; a home that cannot be written is logged and passed over. */
const keep = (
  seams: ReleaseCheckSeams,
  kept: Parameters<typeof keepReleaseCheck>[1]
): Promise<void> =>
  attempt('[UPDATE] The release check could not be kept').promise(
    (async () => keepReleaseCheck(seams.checkFile(), kept))()
  )

/**
 * Read what was kept about this engine version into the server's memory, and
 * answer when the last check was made. Reads the local file only, prints
 * nothing and never rejects, so a start can wait on it.
 *
 * The file is passed over when it is no newer than this server's own last
 * check: a home that cannot be written keeps an old one.
 */
export const recallKeptRelease = async (
  memory: ReleaseCheckMemory,
  current: string,
  seams: Pick<ReleaseCheckSeams, 'checkFile' | 'now'>
): Promise<number | undefined> => {
  const now = seams.now()
  const kept = await attempt('[UPDATE] The kept release check could not be read').promise(
    (async () => readKeptReleaseCheck(seams.checkFile(), now))()
  )
  if (kept === undefined || (kept.current ?? current) !== current) return memory.askedAt
  const { lastCheckAt } = kept
  if (memory.askedAt !== undefined && (lastCheckAt ?? 0) <= memory.askedAt) return memory.askedAt
  const finding =
    kept.finding?.status.current === current
      ? keptFindingAt(kept.finding, lastCheckAt, now)
      : undefined
  if (finding !== undefined) memory.finding = findingAfter(memory.finding, finding)
  return lastCheckAt
}

/** The status of a check that threw: nothing was read. */
const nothingRead = (current: string): ReleaseStatus => ({
  level: 'unknown',
  current,
  cause: { kind: 'latest-unread', failure: { kind: 'network' } },
})

const checkOnce = async (
  memory: ReleaseCheckMemory,
  current: string,
  seams: ReleaseCheckSeams
): Promise<void> => {
  const now = seams.now()
  if (isWithinTheDay(memory.askedAt, now)) return
  // The start read the file already. It is read again here because another
  // server of the same home may have checked since.
  const lastCheckAt = await recallKeptRelease(memory, current, seams)
  announce(memory, seams)
  if (isWithinTheDay(lastCheckAt, now)) return
  // Counted before asking: a check that fails, or a server stopped mid-check,
  // still counts toward the day, and still knows an alert or an update.
  memory.askedAt = now
  const standing = memory.finding
  await keep(seams, {
    lastCheckAt: now,
    current,
    finding: standing !== undefined && outlivesFailure(standing) ? standing : undefined,
  })
  const status = await attempt('[UPDATE] The release check failed').promise(
    seams.readStatus(current, seams.env),
    nothingRead(current)
  )
  const finding = findingAfter(standing, { status, checkedAt: now })
  await keep(seams, { lastCheckAt: now, current, finding })
  memory.finding = finding
  announce(memory, seams)
}

/**
 * Check for releases unless the last check is under a day old. The promise
 * never rejects; nothing in the check can throw into the server. Two callers
 * share one check.
 */
export const runReleaseCheck = (
  memory: ReleaseCheckMemory,
  current: string,
  seams: ReleaseCheckSeams
): Promise<void> => {
  if (memory.running !== undefined) return memory.running
  const running = attempt('[UPDATE] The release check failed')
    .promise(checkOnce(memory, current, seams))
    .finally(() => {
      memory.running = undefined
    })
  memory.running = running
  return running
}
