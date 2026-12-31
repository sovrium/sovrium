/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { refuseCommand, stopCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { printLine } from '@/infrastructure/logging/cli-output'
import {
  isProcessRunning,
  readLockFile,
  removeLockFile,
  type LockFileData,
} from '@/infrastructure/server/lock-file'
import { listenPhrase } from '@/infrastructure/server/lock-liveness'
import { writeReloadNote } from '@/infrastructure/server/reload-note'
import { normaliseReloadMessage } from './config-history-versions'
import { requestReload, type ReloadAnswer } from './reload-request'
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

const GUIDANCE = 'Run `sovrium validate <config>` to check it without touching the running server.'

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

/** Why nothing is known to have been reloaded. */
const notReloaded = (
  answer: Exclude<ReloadAnswer, { readonly _tag: 'Verdict' }>,
  lock: Readonly<LockFileData>
): string => {
  const pid = `PID ${String(lock.pid)}`
  if (answer._tag === 'Silent')
    return `Error: No server was serving — ${pid} is alive but nothing answers on ${listenPhrase(lock)}; removed the stale lock and left that process alone. Nothing was reloaded.`
  if (answer._tag === 'NoConfig')
    return 'Error: The running server was not started from a config file, so there is nothing to reload.'
  if (answer._tag === 'NotSent') return 'Error: Failed to send reload signal'
  return isProcessRunning(lock.pid)
    ? `Error: The server did not confirm the reload within ${String(VERDICT_TIMEOUT_MS / 1000)} s (${pid}).`
    : `Error: The server stopped before it confirmed the reload (${pid}).`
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

  const answer = await requestReload(lockData, {
    timeoutMs: VERDICT_TIMEOUT_MS,
    // BEFORE the signal, so the server finds the note when it runs the reload.
    beforeSignal: () => writeReloadNote(normaliseReloadMessage(message), lockData.pid),
  })
  if (answer._tag === 'Verdict') return report(answer.status)
  if (answer._tag === 'Silent') await removeLockFile()
  return stopCommand(1, notReloaded(answer, lockData))
}

/** `sovrium reload [--message <text>]`, as the command table dispatches it. */
export const reloadCommand = withFlagsAsync(reloadFlags, (args) =>
  handleReloadCommand(args.flags.message)
)
