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
 * app is not asked.
 *
 * Its verdict is the record of the reload that READ the change, never merely
 * the next one: a reload already under way for an earlier save ends after the
 * write too. The record says which version of the files it read (`graphHash`).
 * Applied, it counts when that is the files as the write left them, or as they
 * are now when they were saved again since. Refused, only when it is the files
 * as the write left them: a later save's mistake says nothing of this change.
 * The files as they were before the write never count, put back since or not.
 * No clock is compared: a reload that began before the write can still have
 * read it. An instance older than that field does not say what it read, so its
 * record ends the wait at once: applied, nothing is claimed; refused, the change
 * is refused with it, since a change left in a file the app refuses can stop its
 * next start.
 *
 * The wait is bounded, so an instance that does not reload on save leaves the
 * answer `live: false` rather than hanging it, and one whose status says it
 * does not reload on save is not waited for at all.
 */

import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  isProcessRunning,
  readLockFile,
  type LockFileData,
} from '@/infrastructure/server/lock-file'
import { readStatusDocument, statusFilePathIn } from '@/infrastructure/server/status-file'
import { hashConfigGraph } from './config-graph-hash'
import {
  isVerdictAfter,
  requestReload,
  type ReloadAnswer,
  type ReloadedStatus,
} from './reload-request'
import type { ServerStatusDocument } from '@/infrastructure/server/status-file'

type Env = Readonly<Record<string, string | undefined>>

/** An instance serving the file an operation is about to write. */
export interface RunningApp {
  readonly pid: number
  /** The config file the operation writes, as the operation names it. */
  readonly configPath: string
  /** The environment naming the project folder, when it is not the process's. */
  readonly env?: Env | undefined
  /** Its status file, beside the lock file that named it. */
  readonly statusPath?: string | undefined
  /** Its status before the write: the verdict to wait for is newer than this. */
  readonly before: ServerStatusDocument | undefined
  /** The version of the files before the write: a reload that read it read no change. */
  readonly hashBefore: string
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

/** The lock of the instance serving `configPath` now, or `undefined` when none does. */
const lockServing = async (
  configPath: string,
  lockDir: string | undefined
): Promise<LockFileData | undefined> => {
  const lock = await readLockFile(lockDir)
  if (lock === undefined || !isProcessRunning(lock.pid)) return undefined
  const isIts = lock.configPath !== '' && (await isSameFile(lock.configPath, configPath))
  return isIts ? lock : undefined
}

/** What the instance `lock` names says of itself now. */
const statusOf = async (
  lock: LockFileData,
  lockDir: string | undefined
): Promise<Pick<RunningApp, 'statusPath' | 'before' | 'reloadsOnSave'>> => {
  const statusPath = lockDir === undefined ? undefined : statusFilePathIn(lockDir)
  const before = await readStatusDocument(statusPath)
  return {
    statusPath,
    before,
    reloadsOnSave: before?.pid === lock.pid ? before.reloadsOnSave : undefined,
  }
}

/**
 * The instance serving `configPath` now, or `undefined` when none does: asked
 * of the lock file in `lockDir`, the project's own, or the process's when absent.
 */
export const observeRunningApp = async (
  configPath: string,
  lockDir?: string | undefined,
  env?: Env | undefined
): Promise<RunningApp | undefined> => {
  const lock = await lockServing(configPath, lockDir)
  if (lock === undefined) return undefined
  return {
    pid: lock.pid,
    configPath,
    env,
    ...(await statusOf(lock, lockDir)),
    hashBefore: await hashConfigGraph(configPath, { env }),
  }
}

/**
 * Ask the instance serving `configPath` to reload, as `sovrium reload` does, so
 * that every page open on it is drawn again, and wait for its verdict: the next
 * change must not take it for its own. `undefined` when there is nobody to ask:
 * no instance runs, or it reloads on no save, and its pages then listen for none.
 */
const askToReload = async (
  configPath: string,
  lockDir?: string | undefined
): Promise<ReloadAnswer | undefined> => {
  const lock = await lockServing(configPath, lockDir)
  if (lock === undefined) return undefined
  const { reloadsOnSave, statusPath } = await statusOf(lock, lockDir)
  return reloadsOnSave === true
    ? requestReload(lock, { statusPath, timeoutMs: LIVE_TIMEOUT_MS })
    : undefined
}

/**
 * What the running app did with a change: took it, refused it, or did not say
 * so in time. `unattributed`: it applied a reload without saying which version
 * it read, as a server of 0.52.0 or older does.
 */
export type ChangeVerdict = 'taken' | 'refused' | 'unattributed' | 'silent'

/** What the wait carries from one poll to the next. */
interface Wait {
  /** The files as the write left them. */
  readonly written: string
  readonly deadline: number
  /** The record already found to say nothing of this change, by its instant. */
  readonly passed?: string | undefined
}

/** What a new record says of this change; `undefined` when it says nothing and the wait goes on. */
const verdictOf = async (
  app: RunningApp,
  written: string,
  { state, lastReload: { outcome, graphHash } }: ReloadedStatus
): Promise<ChangeVerdict | undefined> => {
  const applied = outcome === 'success' && state === 'serving'
  if (graphHash === undefined) return applied ? 'unattributed' : 'refused'
  if (graphHash === app.hashBefore) return undefined
  if (graphHash === written) return applied ? 'taken' : 'refused'
  if (!applied) return undefined
  const now = await hashConfigGraph(app.configPath, { env: app.env })
  return graphHash === now ? 'taken' : undefined
}

/** Poll the status until a record says something of this change, each record judged once. */
const awaitVerdict = async (app: RunningApp, wait: Wait): Promise<ChangeVerdict> => {
  const status = await readStatusDocument(app.statusPath)
  const recorded = isVerdictAfter(app, status) ? status : undefined
  if (recorded !== undefined && recorded.lastReload.at !== wait.passed) {
    const verdict = await verdictOf(app, wait.written, recorded)
    if (verdict !== undefined) return verdict
  }
  if (Date.now() >= wait.deadline || !isProcessRunning(app.pid)) return 'silent'
  await Bun.sleep(POLL_INTERVAL_MS)
  return awaitVerdict(app, { ...wait, passed: recorded?.lastReload.at ?? wait.passed })
}

/** What the running app did with the change just written. Called as soon as it is on disk. */
export const awaitTaken = async (app: RunningApp): Promise<ChangeVerdict> => {
  const deadline = Date.now() + LIVE_TIMEOUT_MS
  const written = await hashConfigGraph(app.configPath, { env: app.env })
  return awaitVerdict(app, { written, deadline })
}

/** How an operation learns whether a running app took its change: the seam a unit test replaces. */
export interface LiveWatch {
  readonly observe: (
    configPath: string,
    lockDir?: string | undefined,
    env?: Env | undefined
  ) => Promise<RunningApp | undefined>
  readonly awaitTaken: (app: RunningApp) => Promise<ChangeVerdict>
  /** Have the pages open on it drawn again; `undefined` when there is nobody to ask. */
  readonly askToReload: (
    configPath: string,
    lockDir?: string | undefined
  ) => Promise<ReloadAnswer | undefined>
}

/** The lock file, status file and signal of this machine's running instance. */
export const LIVE_WATCH: LiveWatch = { observe: observeRunningApp, awaitTaken, askToReload }
