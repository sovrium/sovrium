/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { refuseCommand } from '@/cli/runtime/run-command'
import { printLine } from '@/infrastructure/logging/cli-output'
import {
  isProcessRunning,
  readLockFile,
  removeLockFile,
  waitForProcessExit,
} from '@/infrastructure/server/lock-file'
import { listenPhrase, lockLiveness } from '@/infrastructure/server/lock-liveness'

/**
 * Handle the 'stop' command -- read PID from lock file and send SIGTERM
 */
export const handleStopCommand = async (): Promise<void> => {
  const lockData = await readLockFile()
  if (!lockData) {
    return refuseCommand({
      headline: 'No server is running.',
      guidance: "Start one with 'sovrium start <config>'.",
    })
  }

  // A pid that exists while nothing answers where the lock says it serves is
  // not this server: after a reboot it can be any program. Never signal it.
  if ((await lockLiveness(lockData, isProcessRunning)) === 'silent') {
    await removeLockFile()
    printLine(
      `No server was serving — PID ${lockData.pid} is alive but nothing answers on ${listenPhrase(lockData)}; removed the stale lock and left that process alone.`
    )
    return
  }

  // Whether the signal landed decides what we are allowed to claim afterwards.
  // `process.kill` throws ESRCH when the PID is gone, and swallowing that used
  // to print "Server stopped successfully" for a process nobody stopped — a
  // false fact, and the one defect no copy edit can catch.
  const wasRunning = ((): boolean => {
    try {
      process.kill(lockData.pid, 'SIGTERM')
      return true
    } catch {
      return false
    }
  })()

  // Wait for the process to actually go away. A fixed sleep would make
  // "Server stopped." a claim about elapsed time rather than about the server —
  // and a slow shutdown would print it over a process still serving requests.
  const exited = wasRunning ? await waitForProcessExit(lockData.pid) : true

  if (!exited) {
    // Keep the lock file: it is still TRUE. Removing it here would hide a live
    // server from `sovrium start`, which would then boot a second one beside it.
    return refuseCommand({
      headline: `Server (PID ${lockData.pid}) did not exit within 5s after SIGTERM.`,
      guidance: `Force it with 'kill -9 ${lockData.pid}', then run 'sovrium stop' again to clear the lock.`,
    })
  }

  // Belt-and-braces: the server removes its own lock file on the way out.
  await removeLockFile()

  // No guidance line on the success path: the inverse of `stop` is `start`, and
  // an operator who just stopped a server knows it (T18).
  printLine(
    wasRunning
      ? 'Server stopped.'
      : `Server was not running — removed a stale lock file for PID ${lockData.pid}.`
  )
}
