/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { defaultLockDir } from '@/domain/models/process-env/data-dir'
import { ensurePrivateDirectory } from '@/infrastructure/filesystem/private-modes'

const LOCK_FILE_NAME = 'lock'

/**
 * Get the directory for the lock file.
 * Uses SOVRIUM_LOCK_DIR env var if set (e.g., for parallel test isolation),
 * otherwise defaults to the consolidated data dir (`<SOVRIUM_DATA_DIR>`,
 * default `./.sovrium/`).
 */
const getLockDir = (): string => process.env.SOVRIUM_LOCK_DIR || defaultLockDir(process.env)

/**
 * Lock file data stored on disk for server management
 */
export interface LockFileData {
  readonly pid: number
  /** The bound TCP port; absent when the instance serves on a Unix socket. */
  readonly port?: number | undefined
  /** The Unix socket the instance serves on (`SOVRIUM_LISTEN_UNIX`), in place of `port`. */
  readonly socketPath?: string
  /**
   * The host the TCP listener bound (`SOVRIUM_BIND_HOST`), so a liveness probe
   * checks the address the server holds. Absent in a lock an older server wrote.
   */
  readonly host?: string | undefined
  readonly configHash: string
  readonly configPath: string
}

/** How a lock names its listener in a message: `port: 3000` or `socket: /run/app.sock`. */
export const listenLabel = (lock: Readonly<Pick<LockFileData, 'port' | 'socketPath'>>): string =>
  lock.socketPath !== undefined ? `socket: ${lock.socketPath}` : `port: ${String(lock.port)}`

/**
 * Compute a SHA-256 hash of a string and return first 12 hex characters
 */
export const computeConfigHash = (content: string): string => {
  const hasher = new Bun.CryptoHasher('sha256')
  hasher.update(content)
  return hasher.digest('hex').slice(0, 12)
}

/**
 * Get the lock file path (in SOVRIUM_LOCK_DIR or the data dir).
 *
 * Exported so the synchronous shutdown cleanup in `server.ts` resolves the
 * exact same path the async writer uses (single source of truth).
 */
export const getLockFilePath = (): string => lockFilePathIn(getLockDir())

/**
 * The lock file inside one directory. `sovrium restore` names its target data
 * directory on the command line, so it asks this question of a directory that
 * need not be the process's own — but of the SAME file name `sovrium stop` reads.
 */
export const lockFilePathIn = (lockDir: string): string => join(lockDir, LOCK_FILE_NAME)

/**
 * Write a lock file to disk.
 *
 * Creates the lock directory first — the consolidated data dir
 * (`./.sovrium/`) may not exist yet on a fresh project, and is then created
 * private to the service account.
 */
export const writeLockFile = async (data: LockFileData): Promise<void> => {
  ensurePrivateDirectory(getLockDir())
  await writeFile(getLockFilePath(), JSON.stringify(data), 'utf-8')
}

/**
 * Read the lock file from disk, in `lockDir` (the process's own by default)
 * Returns undefined if file does not exist or cannot be parsed
 */
export const readLockFile = async (
  lockDir: string = getLockDir()
): Promise<LockFileData | undefined> => {
  try {
    const content = await readFile(lockFilePathIn(lockDir), 'utf-8')
    return parseJsonText(content) as LockFileData | undefined
  } catch {
    return undefined
  }
}

/**
 * Remove the lock file from disk
 */
export const removeLockFile = async (): Promise<void> => {
  await rm(getLockFilePath(), { force: true })
}

/**
 * Check if a process with the given PID is still running.
 *
 * `kill(pid, 0)` sends nothing; it asks whether the process exists. `EPERM`
 * means it exists and belongs to another account, so it is running: a lock
 * that account's server holds is held, and nothing may start or restart over
 * it. Only `ESRCH` (no such process), or any other failure, reads as gone.
 *
 * @param kill - The signal call, replaceable to prove each answer
 */
export const isProcessRunning = (
  pid: number,
  kill: (pid: number, signal: number) => unknown = process.kill
): boolean => {
  try {
    kill(pid, 0)
    return true
  } catch (error) {
    return (error as { readonly code?: unknown } | undefined)?.code === 'EPERM'
  }
}

/**
 * Poll until the process with `pid` is gone, or `timeoutMs` elapses.
 *
 * Signal delivery is not exit: `process.kill(pid, 'SIGTERM')` returns as soon
 * as the signal is QUEUED, and the target still has to run its handler. A
 * caller that reports success on the strength of the send — or of a fixed
 * sleep — is guessing, and everything downstream (a redeploy, a `restart`, a
 * following `start` that will refuse on a live lock) acts on the guess.
 *
 * @returns `true` when the process has exited, `false` on timeout.
 */
export const waitForProcessExit = async (
  pid: number,
  timeoutMs = 5000,
  intervalMs = 50
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!isProcessRunning(pid)) return true
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return !isProcessRunning(pid)
}
