/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { stopCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { parseMemorySize } from '@/domain/models/process-env/heap-snapshot'
import { printLine } from '@/infrastructure/logging/cli-output'
import {
  takeHeapSnapshotOutcome,
  withdrawHeapSnapshotRequest,
  writeHeapSnapshotRequest,
} from '@/infrastructure/server/heap-snapshot'
import { isProcessRunning, readLockFile, removeLockFile } from '@/infrastructure/server/lock-file'
import { listenPhrase, lockLiveness } from '@/infrastructure/server/lock-liveness'
import type { HeapSnapshotOutcome } from '@/infrastructure/server/heap-snapshot'

/**
 * `sovrium heap-snapshot [--force] [--memory-limit <size>]` — ask the running
 * server to write a snapshot of its heap into its data directory, without
 * stopping it.
 *
 * The command decides nothing and writes nothing where it runs. It finds the
 * server through its lock file, leaves its options beside the lock, sends
 * `SIGUSR2` (what a supervisor sends on its own), and waits for the server's
 * answer: the path it wrote, or why it refused.
 */

/** The flags `sovrium heap-snapshot` reads. */
export const heapSnapshotFlags = defineFlags({
  force: flag.switch('--force'),
  memoryLimit: flag.named('--memory-limit'),
})

/** How long the command waits for the server: a large heap takes a while to write. */
const ANSWER_TIMEOUT_MS = 120_000
const POLL_INTERVAL_MS = 100

/** Wait for the server's answer; `undefined` when none came or the process died first. */
const awaitOutcome = async (
  id: string,
  pid: number,
  deadline: number
): Promise<HeapSnapshotOutcome | undefined> => {
  const outcome = await takeHeapSnapshotOutcome(id)
  if (outcome !== undefined) return outcome
  if (Date.now() >= deadline || !isProcessRunning(pid)) return undefined
  await Bun.sleep(POLL_INTERVAL_MS)
  return awaitOutcome(id, pid, deadline)
}

/** The stated memory limit in bytes, refusing a value that is not a size. */
const statedLimitOf = (memoryLimit: { readonly given: boolean; readonly value?: string }) => {
  if (!memoryLimit.given) return undefined
  const bytes = parseMemorySize(memoryLimit.value ?? '')
  return (
    bytes ?? stopCommand(1, 'Error: --memory-limit takes a size such as 512M, 2G or a byte count.')
  )
}

/** Handle `sovrium heap-snapshot`. */
export const handleHeapSnapshotCommand = async (options: {
  readonly force: boolean
  readonly memoryLimit: { readonly given: boolean; readonly value?: string }
}): Promise<void> => {
  const memoryLimitBytes = statedLimitOf(options.memoryLimit)
  const lockData = await readLockFile()
  if (!lockData) return stopCommand(1, 'Error: No server is running (lock file not found)')
  if (!isProcessRunning(lockData.pid)) return stopCommand(1, 'Error: Server is not running')

  // A pid that serves nothing is not the server the lock describes: never signal it.
  if ((await lockLiveness(lockData, isProcessRunning)) === 'silent') {
    await removeLockFile()
    return stopCommand(
      1,
      `Error: No server was serving — PID ${String(lockData.pid)} is alive but nothing answers on ${listenPhrase(lockData)}; removed the stale lock and left that process alone. No snapshot was taken.`
    )
  }

  const id = crypto.randomUUID()
  await writeHeapSnapshotRequest({
    id,
    pid: lockData.pid,
    at: Date.now(),
    force: options.force,
    memoryLimitBytes,
  })
  try {
    process.kill(lockData.pid, 'SIGUSR2')
  } catch {
    await withdrawHeapSnapshotRequest()
    return stopCommand(1, 'Error: Failed to send the heap snapshot signal')
  }

  const outcome = await awaitOutcome(id, lockData.pid, Date.now() + ANSWER_TIMEOUT_MS)
  if (outcome === undefined) {
    await withdrawHeapSnapshotRequest()
    return stopCommand(
      1,
      isProcessRunning(lockData.pid)
        ? `Error: The server did not answer within ${String(ANSWER_TIMEOUT_MS / 1000)} s (PID ${String(lockData.pid)}); its log says whether a snapshot was written.`
        : `Error: The server stopped before it answered (PID ${String(lockData.pid)}).`
    )
  }
  if ('refusal' in outcome) return stopCommand(1, outcome.refusal)
  printLine(`Heap snapshot written: ${outcome.path}`)
}

/** `sovrium heap-snapshot [--force] [--memory-limit <size>]`, as the command table dispatches it. */
export const heapSnapshotCommand = withFlagsAsync(heapSnapshotFlags, (args) =>
  handleHeapSnapshotCommand(args.flags)
)
