/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The release check `sovrium start` makes in the background, and its notice.
 *
 * - Runs when `SOVRIUM_UPDATE_CHECK` says so (see `resolveUpdateCheck`), for
 *   the installs {@link isUpdateNoticeEligible} names; nothing waits on it.
 * - At most once every 24 hours, and every check counts — an update found, an
 *   install up to date, a failed read — so a server restarting in a loop asks
 *   GitHub once a day. The result is kept with its time in
 *   `~/.sovrium/last-update-check`, under the running user's home.
 * - Prints on stderr, on _update available_ and _security update_ only; a
 *   start inside the window repeats a kept one without asking again. _Up to
 *   date_ and _unknown_ print nothing at start: `sovrium update --check` is
 *   where a failure is reported.
 */

import { mkdir, open, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { detectInstallMethod, type InstallMethod } from '@/cli/commands/update-install-method'
import { releaseStatusLines } from '@/cli/commands/update-status'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { storedNoticeStatus, type ReleaseStatus } from '@/domain/kernel/identity/release-status'
import { resolveUpdateCheck } from '@/domain/models/process-env/update-check'
import { readReleaseStatus } from '@/infrastructure/egress/release-status-reads'
import { bestEffort } from '@/infrastructure/logging/best-effort'
import { logDebug } from '@/infrastructure/logging/logger'
import { compiledBuildStamp, isDevStamp } from '@/infrastructure/process/build-stamp'

const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

/**
 * The most of the kept check file read. A kept check is well under a
 * kilobyte; a larger file is damaged or not ours, and reads as no kept check.
 */
const KEPT_CHECK_MAX_BYTES = 64 * 1024

type Env = Readonly<Record<string, string | undefined>>

/**
 * Whether a startup release notice is worth printing for this install.
 *
 * True where an operator can act on it: `binary` (self-replace), the two
 * package managers, and `docker`, whose container log is where a server's
 * operator looks (the notice names `docker pull`). `desktop` stays excluded:
 * the Sovrium app owns its updates and shows them itself, and a notice telling
 * its user to run a command that declines teaches them to ignore notices.
 *
 * A named predicate rather than an inline condition so the table can be pinned
 * by a test: adding a member to {@link InstallMethod} must be a deliberate
 * decision about the notice, not an omission nobody sees for a release.
 */
export const isUpdateNoticeEligible = (method: InstallMethod): boolean => method !== 'desktop'

/** What the startup check reads and writes, each replaceable by a test. */
export interface UpdateNoticeSeams {
  readonly env: Env
  /** Where the last check is kept; `~/.sovrium/last-update-check` by default. */
  readonly checkFile: string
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
 * synchronous child process for a check that runs in the background; and a
 * source checkout is where `auto` is meant to stay quiet.
 */
const isDevBuildRun = (): boolean => {
  const stamp = compiledBuildStamp()
  return stamp === undefined || isDevStamp(stamp)
}

/** The production seams, each computed only when a test has not given it. */
const resolveSeams = (given: Partial<UpdateNoticeSeams>): UpdateNoticeSeams => ({
  env: given.env ?? process.env,
  checkFile: given.checkFile ?? join(homedir(), '.sovrium', 'last-update-check'),
  now: given.now ?? Date.now,
  write: given.write ?? ((text) => void process.stderr.write(text)),
  installMethod: given.installMethod ?? detectInstallMethod(),
  isDevBuild: given.isDevBuild ?? isDevBuildRun,
  readStatus: given.readStatus ?? readReleaseStatus,
})

/** The last check, as kept: when, for which version, and what it found. */
interface KeptCheck {
  readonly checkedAt: number
  readonly current: string | undefined
  readonly status: ReleaseStatus | undefined
}

/** The kept check file's text, or undefined when it is missing, unreadable or too large. */
const readKeptText = async (checkFile: string): Promise<string | undefined> => {
  const handle = await open(checkFile, 'r').catch(() => undefined)
  if (handle === undefined) return undefined
  try {
    const buffer = Buffer.alloc(KEPT_CHECK_MAX_BYTES + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return bytesRead > KEPT_CHECK_MAX_BYTES ? undefined : buffer.toString('utf8', 0, bytesRead)
  } catch {
    // A file that cannot be read (a directory, a permission refused) is no kept check.
    return undefined
  } finally {
    await handle.close().catch(() => undefined)
  }
}

interface KeptFields {
  readonly checkedAt?: unknown
  readonly current?: unknown
  readonly status?: unknown
}

/** The fields of a kept check; a bare number is the time alone, as earlier releases kept it. */
const keptFieldsOf = (parsed: unknown): KeptFields => {
  if (typeof parsed === 'number') return { checkedAt: parsed }
  return typeof parsed === 'object' && parsed !== null ? (parsed as KeptFields) : {}
}

/**
 * The kept check, or undefined when there is none or it cannot be read. A
 * file holding a bare time is how releases before the status kept it. A time
 * that is not a past instant (a negative one, or one after `now`, from a
 * damaged file or a clock set back) reads as no kept check: it would
 * otherwise hold the check off for as long as it stays in the future.
 */
const readKeptCheck = async (checkFile: string, now: number): Promise<KeptCheck | undefined> => {
  const text = await readKeptText(checkFile)
  if (text === undefined) return undefined
  const fields = keptFieldsOf(parseJsonText(text))
  const { checkedAt } = fields
  if (typeof checkedAt !== 'number' || !(checkedAt >= 0 && checkedAt <= now)) return undefined
  return {
    checkedAt,
    current: typeof fields.current === 'string' ? fields.current : undefined,
    status: storedNoticeStatus(fields.status),
  }
}

const keepCheck = async (
  checkFile: string,
  kept: { readonly checkedAt: number; readonly current: string; readonly status?: ReleaseStatus }
): Promise<void> => {
  await mkdir(dirname(checkFile), { recursive: true })
  await writeFile(checkFile, JSON.stringify(kept))
}

const noticeText = (status: ReleaseStatus, method: InstallMethod): string | undefined =>
  status.level === 'update-available' || status.level === 'security-update'
    ? `\n${releaseStatusLines(status, method).join('\n')}\n\n`
    : undefined

const runCheck = async (current: string, seams: UpdateNoticeSeams): Promise<void> => {
  const now = seams.now()
  const kept = await readKeptCheck(seams.checkFile, now)
  const sameVersion = kept?.current === undefined || kept.current === current
  if (kept !== undefined && sameVersion && now - kept.checkedAt < UPDATE_CHECK_INTERVAL_MS) {
    const repeated =
      kept.status === undefined ? undefined : noticeText(kept.status, seams.installMethod)
    if (repeated !== undefined) seams.write(repeated)
    return
  }
  // Kept before asking: a check that fails, or a server stopped mid-check,
  // still counts toward the day.
  await keepCheck(seams.checkFile, { checkedAt: now, current })
  const status = await seams.readStatus(current, seams.env)
  await keepCheck(seams.checkFile, { checkedAt: now, current, status })
  const notice = noticeText(status, seams.installMethod)
  if (notice !== undefined) seams.write(notice)
}

/** Whether this start asks at all: an install that can act on a notice, and the switch. */
const startupCheck = async (currentVersion: string, given: Partial<UpdateNoticeSeams>) => {
  const seams = resolveSeams(given)
  if (!isUpdateNoticeEligible(seams.installMethod)) return
  if (!resolveUpdateCheck(seams.env, { isDevBuild: seams.isDevBuild })) return
  await runCheck(currentVersion, seams)
}

/**
 * The release check on startup, in the background. Returns the check's
 * promise, which never rejects, for a test to await; `sovrium start` does not.
 * Nothing in it can throw into the start: even resolving the seams happens
 * inside the guarded promise.
 */
export const checkForUpdatesInBackground = async (
  currentVersion: string,
  given: Partial<UpdateNoticeSeams> = {}
): Promise<void> => {
  await bestEffort('[UPDATE] The startup release check failed', {}, (message, cause) =>
    logDebug(message, { cause: cause instanceof Error ? cause.message : String(cause) })
  ).promise(startupCheck(currentVersion, given))
}
