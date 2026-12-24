/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a running instance of THIS app took a change: what `live` in an
 * edit operation's answer reports.
 *
 * The instance is the one the lock file names, and only when it serves the
 * very file the operation wrote, however its path is spelled (links resolved:
 * `/tmp` and `/private/tmp` are one folder on macOS); an instance of another
 * app is not asked. Its
 * verdict is the one `sovrium reload` waits for: a status document from the
 * same process, newer than the one read before the write, carrying a reload
 * record that one did not. The wait is bounded, so an instance that does not
 * reload on save leaves the answer `live: false` rather than hanging it, and
 * one whose status says it does not reload on save is not waited for at all.
 */

import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isProcessRunning, readLockFile } from '@/infrastructure/server/lock-file'
import { readStatusDocument, statusFilePathIn } from '@/infrastructure/server/status-file'
import type { ServerStatusDocument } from '@/infrastructure/server/status-file'

/** An instance serving the file an operation is about to write. */
export interface RunningApp {
  readonly pid: number
  /** Its status file, beside the lock file that named it. */
  readonly statusPath?: string | undefined
  /** Its status before the write: the verdict to wait for is newer than this. */
  readonly before: ServerStatusDocument | undefined
  /**
   * Whether a save reloads it, as its own status says; `undefined` when the
   * status does not say (an older instance), and the wait is then worth trying.
   */
  readonly reloadsOnSave: boolean | undefined
}

/** How long an operation waits for the running app, inside the caller's own budget. */
const LIVE_TIMEOUT_MS = 25_000
const POLL_INTERVAL_MS = 100

/** The file `path` names, links resolved; the path as written when it cannot be resolved. */
const realFileOf = async (path: string): Promise<string> =>
  realpath(resolve(path)).catch(() => resolve(path))

/** Whether two paths name the same file, however each is spelled. */
const isSameFile = async (a: string, b: string): Promise<boolean> =>
  resolve(a) === resolve(b) || (await realFileOf(a)) === (await realFileOf(b))

/**
 * The instance serving `configPath` now, or `undefined` when none does: asked
 * of the lock file in `lockDir`, the project's own, or the process's when absent.
 */
export const observeRunningApp = async (
  configPath: string,
  lockDir?: string | undefined
): Promise<RunningApp | undefined> => {
  const lock = await readLockFile(lockDir)
  if (lock === undefined || !isProcessRunning(lock.pid)) return undefined
  if (lock.configPath === '' || !(await isSameFile(lock.configPath, configPath))) return undefined
  const statusPath = lockDir === undefined ? undefined : statusFilePathIn(lockDir)
  const before = await readStatusDocument(statusPath)
  return {
    pid: lock.pid,
    statusPath,
    before,
    reloadsOnSave: before?.pid === lock.pid ? before.reloadsOnSave : undefined,
  }
}

/** The status this instance published after the write, with a new reload verdict. */
const isVerdictAfter = (
  app: RunningApp,
  candidate: ServerStatusDocument | undefined
): candidate is ServerStatusDocument =>
  candidate !== undefined &&
  candidate.pid === app.pid &&
  candidate.lastReload !== undefined &&
  candidate.seq > (app.before?.pid === app.pid ? app.before.seq : 0) &&
  candidate.lastReload.at !== (app.before?.pid === app.pid ? app.before.lastReload?.at : undefined)

const awaitVerdict = async (
  app: RunningApp,
  deadline: number
): Promise<ServerStatusDocument | undefined> => {
  const status = await readStatusDocument(app.statusPath)
  if (isVerdictAfter(app, status)) return status
  if (Date.now() >= deadline || !isProcessRunning(app.pid)) return undefined
  await Bun.sleep(POLL_INTERVAL_MS)
  return awaitVerdict(app, deadline)
}

/** What the running app did with the change: took it, refused it, or said nothing in time. */
export const awaitTaken = async (app: RunningApp): Promise<'taken' | 'refused' | 'silent'> => {
  const verdict = await awaitVerdict(app, Date.now() + LIVE_TIMEOUT_MS)
  if (verdict === undefined) return 'silent'
  return verdict.lastReload?.outcome === 'success' && verdict.state === 'serving'
    ? 'taken'
    : 'refused'
}

/** How an operation learns whether a running app took its change: the seam a unit test replaces. */
export interface LiveWatch {
  readonly observe: (
    configPath: string,
    lockDir?: string | undefined
  ) => Promise<RunningApp | undefined>
  readonly awaitTaken: (app: RunningApp) => Promise<'taken' | 'refused' | 'silent'>
}

/** The lock file and status file of this machine's running instance. */
export const LIVE_WATCH: LiveWatch = { observe: observeRunningApp, awaitTaken }
