/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { refuseCommand, stopCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { printLine } from '@/infrastructure/logging/cli-output'
import { isProcessRunning, readLockFile, removeLockFile } from '@/infrastructure/server/lock-file'
import { listenPhrase, lockLiveness } from '@/infrastructure/server/lock-liveness'
import { writeReloadNote } from '@/infrastructure/server/reload-note'
import { readStatusDocument } from '@/infrastructure/server/status-file'
import { normaliseReloadMessage } from './config-history-versions'
import type { ConfigFinding } from '@/domain/kernel/config-parsing/decode-report-format'
import type { ServerStatusDocument } from '@/infrastructure/server/status-file'

/**
 * `sovrium reload` — ask the running server to apply its config file, and
 * report what the SERVER did.
 *
 * The command decides nothing. It signals the process (SIGUSR1), and the
 * server runs the reload `--watch` runs on a save: load and decode the config
 * graph, swap a render-only change into the live listener, restart in place on
 * the same port for a change to a restart-class key, or refuse and keep
 * serving. That path publishes its verdict in `status.json`, and the command
 * waits for it — so what it prints is what happened, never what it asked for.
 *
 * `--message` is a one-line note on the version the reload keeps in the config
 * history (`sovrium history`). It travels beside the signal as a request file in
 * the lock directory, and a reload the server refuses records nothing.
 */

/** The flags `sovrium reload` reads. */
export const reloadFlags = defineFlags({
  message: flag.value('--message'),
})

/** How long the command waits for the server's verdict. */
const VERDICT_TIMEOUT_MS = 120_000
const POLL_INTERVAL_MS = 100

const GUIDANCE = 'Run `sovrium validate <config>` to check it without touching the running server.'

/**
 * The record this reload published: written by the same process, after the
 * one read before the signal, and carrying a verdict that record did not. A
 * restart-class reload also publishes its new server's boot, which carries the
 * previous verdict — waiting for a NEW `lastReload` skips it.
 */
const isVerdictOf = (
  pid: number,
  before: ServerStatusDocument | undefined,
  candidate: ServerStatusDocument | undefined
): candidate is ServerStatusDocument =>
  candidate !== undefined &&
  candidate.pid === pid &&
  candidate.lastReload !== undefined &&
  candidate.seq > (before?.pid === pid ? before.seq : 0) &&
  candidate.lastReload.at !== (before?.pid === pid ? before.lastReload?.at : undefined)

/** Wait for the verdict; `undefined` when none came or the process died first. */
const awaitVerdict = async (
  pid: number,
  before: ServerStatusDocument | undefined,
  deadline: number
): Promise<ServerStatusDocument | undefined> => {
  const status = await readStatusDocument()
  if (isVerdictOf(pid, before, status)) return status
  if (Date.now() >= deadline || !isProcessRunning(pid)) return undefined
  await Bun.sleep(POLL_INTERVAL_MS)
  return awaitVerdict(pid, before, deadline)
}

const findingLines = (findings: readonly ConfigFinding[]): readonly string[] =>
  findings.map((finding) =>
    finding.path === '' ? finding.message : `${finding.path}: ${finding.message}`
  )

const seconds = (durationMs: number): string => `${(durationMs / 1000).toFixed(1)} s`

/** The line a successful reload prints. */
const successLine = (status: ServerStatusDocument): string => {
  const record = status.lastReload
  if (record?.kind !== 'restart')
    return `Configuration reloaded in place in ${String(record?.durationMs ?? 0)} ms — open connections were kept.`
  const where = status.port === undefined ? 'its socket' : `port ${String(status.port)}`
  const why = record.reason === undefined ? '' : ` (${record.reason} changed)`
  return `Configuration reloaded — the server restarted on ${where} in ${seconds(record.durationMs)}${why}; open connections were closed.`
}

/** Print the verdict, exiting 1 for anything but a reload that was applied. */
const report = (status: ServerStatusDocument): void => {
  const record = status.lastReload
  if (record?.outcome === 'success') {
    printLine(successLine(status))
    return
  }
  const headline =
    record?.outcome === 'kept'
      ? 'Sovrium refused this configuration — nothing was reloaded.'
      : record?.outcome === 'rolled-back'
        ? 'The new configuration did not boot, so the server went back to the previous one.'
        : 'The new configuration did not boot, and the previous one did not either: the server is down.'
  return refuseCommand({
    headline,
    detail: findingLines(record?.findings ?? []),
    guidance: GUIDANCE,
  })
}

/** Handle `sovrium reload`: signal the running server and print what it did. */
export const handleReloadCommand = async (message?: string): Promise<void> => {
  const lockData = await readLockFile()
  if (!lockData) {
    return stopCommand(1, 'Error: No server is running (lock file not found)')
  }

  if (!isProcessRunning(lockData.pid)) {
    return stopCommand(1, 'Error: Server is not running')
  }

  // A pid that serves nothing is not the server the lock describes: after a
  // reboot it can be any program, and SIGUSR1 would end it. Never signal it.
  if ((await lockLiveness(lockData, isProcessRunning)) === 'silent') {
    await removeLockFile()
    return stopCommand(
      1,
      `Error: No server was serving — PID ${String(lockData.pid)} is alive but nothing answers on ${listenPhrase(lockData)}; removed the stale lock and left that process alone. Nothing was reloaded.`
    )
  }

  if (!lockData.configPath) {
    return stopCommand(
      1,
      'Error: The running server was not started from a config file, so there is nothing to reload.'
    )
  }

  const before = await readStatusDocument()
  // BEFORE the signal, so the server finds the note when it runs the reload.
  await writeReloadNote(normaliseReloadMessage(message), lockData.pid)
  try {
    process.kill(lockData.pid, 'SIGUSR1')
  } catch {
    return stopCommand(1, 'Error: Failed to send reload signal')
  }

  const verdict = await awaitVerdict(lockData.pid, before, Date.now() + VERDICT_TIMEOUT_MS)
  if (verdict === undefined) {
    return stopCommand(
      1,
      isProcessRunning(lockData.pid)
        ? `Error: The server did not confirm the reload within ${String(VERDICT_TIMEOUT_MS / 1000)} s (PID ${String(lockData.pid)}).`
        : `Error: The server stopped before it confirmed the reload (PID ${String(lockData.pid)}).`
    )
  }
  report(verdict)
}

/** `sovrium reload [--message <text>]`, as the command table dispatches it. */
export const reloadCommand = withFlagsAsync(reloadFlags, (args) =>
  handleReloadCommand(args.flags.message)
)
