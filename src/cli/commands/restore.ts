/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium restore <file> [--data-dir <dir>] [--force]`
 *
 * The inverse of `sovrium backup`: the config tree into the current directory,
 * the database, key and uploads into the data directory. Every refusal — not a
 * backup, newer engine, live server, occupied target, damaged entry — happens
 * before the first byte is written. The order lives in the
 * `restoreBackup` use-case; this file resolves the targets and prints.
 */

import { join, resolve } from 'node:path'
import { Cause, Effect, Exit, Fiber, Option, Ref } from 'effect'
import { RestoreProgress, type PostgresNames } from '@/application/ports/services/restore-progress'
import { restoreBackup } from '@/application/use-cases/server/restore-programs'
import { causeLines } from '@/application/use-cases/server/restore-refusal'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { leftOutNotices } from '@/cli/runtime/left-out-notice'
import { refuseCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { serverFilesOf } from '@/cli/runtime/server-files'
import { warnUnusedPostgresSettings } from '@/cli/runtime/unused-postgres-settings'
import { withoutPasswordOf } from '@/domain/kernel/sanitize/redact-connection-url'
import { terminalLine, terminalLines, terminalName } from '@/domain/kernel/sanitize/terminal-text'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { backupWorkspaceFor } from '@/infrastructure/filesystem/backup-workspace-live'
import { CLI_INDENT, inflect, printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { readDatabaseSource, readStorageConfig } from '../runtime/install-sources'
import { getCurrentVersion } from './update'
import type { BackupIoError } from '@/application/ports/services/backup-workspace'
import type { RestoreRefusal, RestoreStopped } from '@/application/use-cases/server/restore-refusal'
import type { RestoreRequest, RestoreSummary } from '@/application/use-cases/server/restore-summary'

/** Everything `sovrium restore` reads from the command line. */
export interface RestoreCommandOptions {
  readonly archivePath: string | undefined
  readonly dataDir: string | undefined
  readonly force: boolean
}

/**
 * Refuse; what the archive or a failed tool says is printed with its control
 * characters shown. The headline and the guidance are one line each, whatever
 * name they quote.
 */
const fail = (headline: string, guidance: string, detail?: readonly string[]): never =>
  refuseCommand({
    headline: terminalLine(headline),
    guidance: terminalLine(guidance),
    ...(detail === undefined ? {} : { detail: detail.map(terminalLines) }),
  })

/** `DATABASE_URL` when it names PostgreSQL; an unreadable value is refused by the caller. */
const readPostgresUrl = (): string | undefined | { readonly error: string } => {
  const database = readDatabaseSource()
  if ('error' in database) return database
  return database.dialect === 'postgres' ? database.url : undefined
}

/**
 * Where the restored server will look for uploads, resolved as the server
 * resolves it at boot. Unset storage on PostgreSQL, or the database provider,
 * means the database; an environment with no usable storage keeps today's
 * local folder.
 */
const readStorageDestination = ():
  RestoreRequest['storageDestination'] | { readonly error: string } => {
  const storage = readStorageConfig()
  if ('error' in storage) return storage
  return storage.provider === 'bytea' ? 'database' : storage.provider === 's3' ? 's3' : 'local'
}

/** The `Restored …` line, its data block (T22, T24/T25), then the files it left out, if any. */
export const formatReport = (summary: RestoreSummary, projectDirectory: string) => {
  const leftOut = leftOutNotices(summary.leftOut)
  return [
    `Restored the backup taken on ${terminalName(summary.manifest.createdAt.slice(0, 10))} by Sovrium v${terminalName(summary.manifest.engineVersion)}.`,
    '',
    `Database: ${summary.database}`,
    `Encryption key: ${summary.keyPath ?? `not in the backup (set ${summary.manifest.encryptionKey.source === 'environment' ? terminalName(summary.manifest.encryptionKey.variable) : 'SOVRIUM_ENCRYPTION_KEY'})`}`,
    `Config: ${inflect(summary.configFiles, 'file')} (${projectDirectory})`,
    summary.manifest.storage.provider === 'local'
      ? `Storage: ${inflect(summary.storageFiles, 'file')} (${summary.storageLocation})`
      : `Storage: ${summary.manifest.storage.provider}, ${inflect(summary.manifest.storage.files, 'file')} listed, not in the backup`,
    // Counted, never named: their keys carry the uploaders' file names.
    ...(summary.storageFilesLeft > 0
      ? [
          `Left in the backup: ${inflect(summary.storageFilesLeft, 'file')} (owed a delete or still being uploaded)`,
        ]
      : []),
    ...(summary.storageFilesUndescribed > 0
      ? [
          `Left in the backup: ${inflect(summary.storageFilesUndescribed, 'file')} (described by no file record)`,
        ]
      : []),
    `Checksums: ${summary.verified} of ${summary.verified} verified`,
  ]
    .map((line, index) => (index < 2 ? line : `${CLI_INDENT}${line}`))
    .concat(leftOut.length === 0 ? [] : ['', ...leftOut])
    .join('\n')
}

/** What a restore says before the database runs a PostgreSQL backup: whose rights it runs with. */
export const replayNotice = ({ database, role }: PostgresNames) =>
  terminalLine(
    `This backup is SQL: the database "${database}" runs it with the rights of the role "${role}". Restore only a backup you made or trust.`
  )

/** The archive's absolute path, or a refusal when none was named or it is missing. */
const requireArchive = async (archivePath: string | undefined): Promise<string> => {
  if (archivePath === undefined) {
    return fail(
      'No backup file was named — nothing was restored.',
      "Pass the archive 'sovrium backup' wrote: sovrium restore <file>."
    )
  }
  const absolute = resolve(archivePath)
  if (!(await Bun.file(absolute).exists())) {
    return fail(
      `The file ${absolute} does not exist — nothing was restored.`,
      'Check the path to the backup, then run the command again.'
    )
  }
  return absolute
}

/** Resolve every target from the command line and the environment. */
const buildRequest = async (
  options: RestoreCommandOptions,
  archivePath: string
): Promise<RestoreRequest> => {
  const postgresUrl = readPostgresUrl()
  if (typeof postgresUrl === 'object') {
    return fail(
      'DATABASE_URL does not name a database Sovrium can restore into — nothing was restored.',
      'Correct DATABASE_URL, or unset it to restore into SQLite.',
      [postgresUrl.error]
    )
  }
  const storageDestination = readStorageDestination()
  if (typeof storageDestination === 'object') {
    return fail(
      'The storage settings do not name a place the uploads can go — nothing was restored.',
      'Correct the STORAGE_* variables, or unset STORAGE_PROVIDER.',
      [storageDestination.error]
    )
  }
  const dataDirectory =
    options.dataDir === undefined ? parseDataDir(process.env) : resolve(options.dataDir)
  return {
    archivePath,
    projectDirectory: process.cwd(),
    dataDirectory,
    serverFiles: await serverFilesOf(process.cwd()),
    lockDirectory: process.env.SOVRIUM_LOCK_DIR || dataDirectory,
    storageDirectory: process.env.STORAGE_LOCAL_DIRECTORY
      ? resolve(process.env.STORAGE_LOCAL_DIRECTORY)
      : join(dataDirectory, 'storage'),
    storageDestination,
    force: options.force,
    engineVersion: await getCurrentVersion(),
    postgresUrl,
    environmentKey: process.env.SOVRIUM_ENCRYPTION_KEY || undefined,
  }
}

/** Every way a restore ends without a summary. */
type RestoreFailure = RestoreRefusal | RestoreStopped | BackupIoError

/** The exit code of a process ended by a signal: 128 plus its number. */
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const

type StopSignal = keyof typeof SIGNAL_EXIT_CODES

/**
 * Run the restore as a fiber that `SIGINT` and `SIGTERM` interrupt rather than
 * kill: interruption runs the restore's own cleanup (the migrate child is
 * stopped, the PostgreSQL database emptied again, the temporary copy of the
 * data removed). A second signal while that runs is ignored, with a note.
 * Resolves with the outcome, or the signal that interrupted it and whether a part
 * of the backup may have been kept.
 */
const runInterruptibly = async (
  request: RestoreRequest
): Promise<
  | {
      readonly _tag: 'Done'
      readonly exit: Exit.Exit<RestoreSummary, RestoreFailure>
    }
  | {
      readonly _tag: 'Interrupted'
      readonly signal: StopSignal
      readonly mayHoldPart: boolean
    }
> => {
  // Forked rather than awaited: the signal handlers need the fiber to interrupt it.
  const mayHoldPart = Ref.makeUnsafe(false)
  const beforeReplay = (names: PostgresNames) => Effect.sync(() => printStderr(replayNotice(names)))
  const fiber = Effect.runFork(
    restoreBackup(request).pipe(
      Effect.provideService(RestoreProgress, { mayHoldPart, beforeReplay }),
      Effect.provide(backupWorkspaceFor(request.projectDirectory))
    )
  )
  let received: StopSignal | undefined
  const onSignal = (signal: StopSignal) => () => {
    if (received !== undefined) {
      printStderr('Cleanup is in progress; the restore stops as soon as it has finished.')
      return
    }
    received = signal
    printStderr('Interrupting the restore and cleaning up…')
    Effect.runFork(Fiber.interrupt(fiber))
  }
  const handlers = { SIGINT: onSignal('SIGINT'), SIGTERM: onSignal('SIGTERM') }
  process.on('SIGINT', handlers.SIGINT)
  process.on('SIGTERM', handlers.SIGTERM)
  try {
    const exit = await new Promise<Exit.Exit<RestoreSummary, RestoreFailure>>((settle) => {
      fiber.addObserver(settle)
    })
    return received !== undefined && Exit.hasInterrupts(exit)
      ? { _tag: 'Interrupted', signal: received, mayHoldPart: Ref.getUnsafe(mayHoldPart) }
      : { _tag: 'Done', exit }
  } finally {
    process.off('SIGINT', handlers.SIGINT)
    process.off('SIGTERM', handlers.SIGTERM)
  }
}

/** What a restore that failed prints: that nothing was restored only when nothing was. */
export const failureWording = (
  failure: Readonly<RestoreFailure>
): {
  readonly headline: string
  readonly guidance: string
  readonly detail?: readonly string[]
} => {
  switch (failure._tag) {
    case 'RestoreRefusal':
      return {
        headline: `${failure.reason} — nothing was restored.`,
        guidance: failure.guidance,
        ...(failure.detail === undefined ? {} : { detail: failure.detail }),
      }
    case 'RestoreStopped':
      return {
        headline: `${failure.headline}.`,
        guidance: failure.guidance,
        detail: failure.detail,
      }
    case 'BackupIoError':
      return {
        headline: `Sovrium could not ${failure.action} — nothing was restored.`,
        guidance: "Fix the cause above, then run the same 'sovrium restore' command again.",
        detail: causeLines(failure.cause),
      }
  }
}

/** What a restore a signal interrupted prints. */
export const interruptionWording = (
  signal: StopSignal,
  { mayHoldPart, force }: { readonly mayHoldPart: boolean; readonly force: boolean }
) =>
  mayHoldPart
    ? {
        headline: `The restore was interrupted by ${signal}.`,
        guidance: `A part of the backup may have been written. ${
          force
            ? 'Run the same command again, --force included.'
            : "Run 'sovrium restore' again with --force."
        }`,
      }
    : {
        headline: `The restore was interrupted by ${signal} — nothing was restored.`,
        guidance: "Run 'sovrium restore' again when you are ready.",
      }

/** What a restore that met an error of the engine's own prints. */
export const UNEXPECTED_WORDING = {
  headline: 'The restore stopped on an unexpected error.',
  guidance:
    'A part of the backup may have been written. Run the command again; if it keeps failing, report it with sovrium report.',
} as const

/** Handle `sovrium restore`. Exits 1 on any refusal, 130/143 when interrupted; returns on success. */
export const handleRestoreCommand = async (options: RestoreCommandOptions): Promise<void> => {
  const request = await buildRequest(options, await requireArchive(options.archivePath))
  if (request.postgresUrl !== undefined) warnUnusedPostgresSettings('restore')
  const run = await runInterruptibly(request)

  if (run._tag === 'Interrupted') {
    return refuseCommand({
      ...interruptionWording(run.signal, { mayHoldPart: run.mayHoldPart, force: request.force }),
      exitCode: SIGNAL_EXIT_CODES[run.signal],
    })
  }

  if (Exit.isFailure(run.exit)) {
    const failure = Exit.findErrorOption(run.exit)
    const { headline, guidance, detail } = Option.isSome(failure)
      ? failureWording(failure.value)
      : { ...UNEXPECTED_WORDING, detail: [Cause.pretty(run.exit.cause)] }
    // Whatever a tool or a driver quoted, the password of the address is not printed.
    return fail(
      headline,
      guidance,
      detail?.map((line) => withoutPasswordOf(request.postgresUrl ?? '', line))
    )
  }

  const summary = run.exit.value
  printLine(formatReport(summary, request.projectDirectory))
  summary.warnings.forEach((warning) => printStderr(terminalLine(`Warning: ${warning}`)))
}

/** The flags `sovrium restore` reads beyond the shared ones. */
export const restoreFlags = defineFlags({ dataDir: flag.path('--data-dir') })

/** `sovrium restore`, as the dispatcher runs it. */
export const restoreCommand = withFlagsAsync(restoreFlags, ({ flags, ...args }) =>
  handleRestoreCommand({
    archivePath: args.configFile,
    dataDir: flags.dataDir,
    force: args.forceFlag,
  })
)
