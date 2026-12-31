/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Asking a running server to reload, and the verdict it publishes.
 *
 * One signal for every caller: `sovrium reload`, and the desktop app once it has
 * put values back in the records, so that the pages already open show them. The
 * server runs the reload `--watch` runs on a save, even when no file changed, and
 * publishes what it did in `status.json`.
 */

import { isProcessRunning, type LockFileData } from '@/infrastructure/server/lock-file'
import { lockLiveness } from '@/infrastructure/server/lock-liveness'
import { readStatusDocument, type ServerStatusDocument } from '@/infrastructure/server/status-file'

const POLL_INTERVAL_MS = 100

/** A server whose verdict is waited for, with the status it had before what it judges. */
interface AwaitedServer {
  readonly pid: number
  /** Its status file; the process's own when absent. */
  readonly statusPath?: string | undefined
  readonly before: ServerStatusDocument | undefined
}

/** A status holding the record of a reload. */
export type ReloadedStatus = ServerStatusDocument & {
  readonly lastReload: NonNullable<ServerStatusDocument['lastReload']>
}

/**
 * Whether `candidate` is a verdict this server published since `before`: written
 * by the same process, after it, and carrying a verdict it did not. A
 * restart-class reload also publishes its new server's boot, which carries the
 * previous verdict: waiting for a NEW `lastReload` skips it.
 */
export const isVerdictAfter = (
  { pid, before }: AwaitedServer,
  candidate: ServerStatusDocument | undefined
): candidate is ReloadedStatus =>
  candidate !== undefined &&
  candidate.pid === pid &&
  candidate.lastReload !== undefined &&
  candidate.seq > (before?.pid === pid ? before.seq : 0) &&
  candidate.lastReload.at !== (before?.pid === pid ? before.lastReload?.at : undefined)

/**
 * Whether the reload of `lastReload` began at `instant` or later, so that it read
 * the files as they were then, or a later save. A reload already under way at
 * that instant publishes its verdict after it, and may have read earlier files.
 */
const beganSince = (instant: number, { at, durationMs }: ReloadedStatus['lastReload']): boolean =>
  Date.parse(at) - durationMs >= instant

/**
 * Wait for the verdict of a reload that began since `asked`; `undefined` when
 * none came or the process died first. One always comes: the server runs a
 * reload for every request, after the one under way when there is one.
 */
const awaitVerdict = async (
  server: AwaitedServer,
  asked: number,
  deadline: number
): Promise<ServerStatusDocument | undefined> => {
  const status = await readStatusDocument(server.statusPath)
  if (isVerdictAfter(server, status) && beganSince(asked, status.lastReload)) return status
  if (Date.now() >= deadline || !isProcessRunning(server.pid)) return undefined
  await Bun.sleep(POLL_INTERVAL_MS)
  return awaitVerdict(server, asked, deadline)
}

/** What asking came to. */
export type ReloadAnswer =
  /** The process lives and serves nothing where its lock says: it was not signalled. */
  | { readonly _tag: 'Silent' }
  /** The server was started from no config file: it was not signalled. */
  | { readonly _tag: 'NoConfig' }
  | { readonly _tag: 'NotSent'; readonly cause: unknown }
  /** Signalled, and no verdict came in time. */
  | { readonly _tag: 'NoVerdict' }
  | { readonly _tag: 'Verdict'; readonly status: ServerStatusDocument }

/** Where the verdict is read, how long it is waited for, and what is done just before the signal. */
interface ReloadRequest {
  readonly statusPath?: string | undefined
  readonly timeoutMs: number
  readonly beforeSignal?: () => Promise<void>
}

/**
 * Ask the server `lock` names to reload, and wait for the verdict of a reload
 * that began once it was asked, never of one already under way.
 *
 * A pid that serves nothing is not the server the lock describes: after a
 * reboot it can be any program, and SIGUSR1 would end it. It is never signalled.
 */
export const requestReload = async (
  lock: Readonly<LockFileData>,
  { statusPath, timeoutMs, beforeSignal }: ReloadRequest
): Promise<ReloadAnswer> => {
  if ((await lockLiveness(lock, isProcessRunning)) === 'silent') return { _tag: 'Silent' }
  if (!lock.configPath) return { _tag: 'NoConfig' }
  const before = await readStatusDocument(statusPath)
  await beforeSignal?.()
  const asked = Date.now()
  try {
    process.kill(lock.pid, 'SIGUSR1')
  } catch (cause) {
    return { _tag: 'NotSent', cause }
  }
  const status = await awaitVerdict({ pid: lock.pid, statusPath, before }, asked, asked + timeoutMs)
  return status === undefined ? { _tag: 'NoVerdict' } : { _tag: 'Verdict', status }
}
