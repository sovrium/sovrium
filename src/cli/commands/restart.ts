/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolve } from 'node:path'
import { refuseCommand, stopCommand } from '@/cli/runtime/run-command'
import { printLine } from '@/infrastructure/logging/cli-output'
import { isBunfsPath } from '@/infrastructure/process/package-paths'
import {
  isProcessRunning,
  readLockFile,
  removeLockFile,
  waitForProcessExit,
} from '@/infrastructure/server/lock-file'
import { lockLiveness } from '@/infrastructure/server/lock-liveness'

/**
 * The command line that starts `configFile` with the program running now.
 *
 * `process.execPath` is the compiled binary itself, or the `bun` executable
 * when running from source or from a bundle — in which case the entry script
 * (`process.argv[1]`) comes next. A compiled binary's `argv[1]` is a path
 * inside its own embedded file system, never a script to pass back. Spawning
 * `bun run src/cli/index.ts` instead would only work inside a checkout of this
 * repository: from an installed binary, or from any other directory, the
 * running server would be stopped and nothing would replace it.
 */
const relaunchCommand = (configFile: string): readonly string[] => {
  const entry = process.argv[1]
  const viaScript = entry !== undefined && !isBunfsPath(entry)
  return [process.execPath, ...(viaScript ? [entry] : []), 'start', configFile]
}

/**
 * Handle the 'restart' command -- stop current server, start new one in background
 */
export const handleRestartCommand = async (configFile?: string): Promise<void> => {
  const { spawn } = await import('node:child_process')
  const lockData = await readLockFile()
  const liveness =
    lockData === undefined ? undefined : await lockLiveness(lockData, isProcessRunning)

  // A pid that serves nothing is not the server the lock describes: drop the
  // lock without signalling it, and start the new server as over an exited one.
  if (liveness === 'silent') await removeLockFile()

  // If server is running, stop it first
  if (lockData && liveness === 'serving') {
    try {
      process.kill(lockData.pid, 'SIGTERM')
    } catch {
      // Process may already be dead
    }
    // Wait for the old server to actually exit. Spawning the replacement on a
    // fixed sleep would put two servers on the same port and the same lock
    // file — so a stubborn old process fails the restart HERE, before anything
    // new is started.
    const exited = await waitForProcessExit(lockData.pid)
    if (!exited) {
      return refuseCommand({
        headline: `Server (PID ${lockData.pid}) did not exit within 5s after SIGTERM. Nothing was restarted.`,
        guidance: `Force it with 'kill -9 ${lockData.pid}', then run 'sovrium start <config>'.`,
      })
    }
    await removeLockFile()
  }

  // Use provided config file, or fall back to config path from lock file
  const effectiveConfigFile = configFile || lockData?.configPath

  if (!effectiveConfigFile) {
    return stopCommand(1, 'Error: No config file specified and none found in lock file')
  }

  // Start the new server as a detached background process, from the SAME
  // program this command runs in — see `relaunchCommand`. It inherits this
  // command's environment: a `PORT` set here is the port it binds, and only an
  // unset one becomes `0`, a free port the lock file then reports.
  const [command, ...args] = relaunchCommand(resolve(effectiveConfigFile))
  const child = spawn(command ?? process.execPath, args, {
    env: { ...process.env, PORT: process.env['PORT'] || '0' },
    stdio: 'ignore',
    detached: true,
  })
  child.unref()

  // Wait for the new server to create its lock file
  let attempts = 0
  while (attempts < 50) {
    await new Promise((r) => setTimeout(r, 200))
    const newLock = await readLockFile()
    if (newLock && newLock.pid !== lockData?.pid) {
      // The spawn uses PORT=0, so the new port is knowable ONLY from the lock
      // file the restarted server just wrote. Reporting it is the whole point.
      const where =
        newLock.socketPath !== undefined
          ? `the socket ${newLock.socketPath}`
          : `http://localhost:${String(newLock.port)}`
      printLine(`Server restarted on ${where}.`)
      return
    }
    attempts++
  }

  // Naming the old server's fate is the half the operator most needs: at this
  // point it is already gone, so "timed out" alone reads as a no-op.

  return refuseCommand({
    headline: 'The new server did not start within 10s. The old one was already stopped.',
    guidance: "Run 'sovrium start <config>' in the foreground to see why it failed.",
  })
}
