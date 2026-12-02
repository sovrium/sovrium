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
import { Cause, Effect, Exit, Fiber, Option } from 'effect'
import { restoreBackup } from '@/application/use-cases/server/restore-programs'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { refuseCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { BackupWorkspaceLive } from '@/infrastructure/filesystem/backup-workspace-live'
import { CLI_INDENT, inflect, printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { readDatabaseSource, readStorageConfig } from '../runtime/install-sources'
import { getCurrentVersion } from './update'
import type { BackupIoError } from '@/application/ports/services/backup-workspace'
import type { RestoreRefusal } from '@/application/use-cases/server/restore-refusal'
import type { RestoreRequest, RestoreSummary } from '@/application/use-cases/server/restore-summary'

/** Everything `sovrium restore` reads from the command line. */
export interface RestoreCommandOptions {
  readonly archivePath: string | undefined
  readonly dataDir: string | undefined
  readonly force: boolean
}

const fail = (headline: string, guidance: string, detail?: readonly string[]): never =>
  refuseCommand({ headline, guidance, ...(detail === undefined ? {} : { detail }) })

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

/** The `Restored …` line and its data block (T22, T24/T25). */
const formatReport = (summary: RestoreSummary, projectDirectory: string) =>
  [
    `Restored the backup taken on ${summary.manifest.createdAt.slice(0, 10)} by Sovrium v${summary.manifest.engineVersion}.`,
    '',
    `Database: ${summary.database}`,
    `Encryption key: ${summary.keyPath ?? `not in the backup (set ${summary.manifest.encryptionKey.source === 'environment' ? summary.manifest.encryptionKey.variable : 'SOVRIUM_ENCRYPTION_KEY'})`}`,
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
    .join('\n')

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

/** The exit code of a process ended by a signal: 128 plus its number. */
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const

type StopSignal = keyof typeof SIGNAL_EXIT_CODES

/**
 * Run the restore as a fiber that `SIGINT` and `SIGTERM` interrupt rather than
 * kill: interruption runs the restore's own cleanup (the migrate child is
 * stopped, the PostgreSQL database emptied again, the temporary copy of the
 * data removed). A second signal while that runs is ignored, with a note.
 * Resolves with the outcome, or the signal that interrupted it.
 */
const runInterruptibly = async (
  request: RestoreRequest
): Promise<
  | {
      readonly _tag: 'Done'
      readonly exit: Exit.Exit<RestoreSummary, RestoreRefusal | BackupIoError>
    }
  | { readonly _tag: 'Interrupted'; readonly signal: StopSignal }
> => {
  // Forked rather than awaited: the signal handlers need the fiber to interrupt it.
  const fiber = Effect.runFork(restoreBackup(request).pipe(Effect.provide(BackupWorkspaceLive)))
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
    const exit = await new Promise<Exit.Exit<RestoreSummary, RestoreRefusal | BackupIoError>>(
      (settle) => {
        fiber.addObserver(settle)
      }
    )
    return received !== undefined && Exit.hasInterrupts(exit)
      ? { _tag: 'Interrupted', signal: received }
      : { _tag: 'Done', exit }
  } finally {
    process.off('SIGINT', handlers.SIGINT)
    process.off('SIGTERM', handlers.SIGTERM)
  }
}

/** Handle `sovrium restore`. Exits 1 on any refusal, 130/143 when interrupted; returns on success. */
export const handleRestoreCommand = async (options: RestoreCommandOptions): Promise<void> => {
  const request = await buildRequest(options, await requireArchive(options.archivePath))
  const run = await runInterruptibly(request)

  if (run._tag === 'Interrupted') {
    return refuseCommand({
      headline: `The restore was interrupted by ${run.signal} — nothing was restored.`,
      guidance: "Run 'sovrium restore' again when you are ready.",
      exitCode: SIGNAL_EXIT_CODES[run.signal],
    })
  }

  const outcome = Exit.isSuccess(run.exit)
    ? { _tag: 'Success' as const, success: run.exit.value }
    : { _tag: 'Failure' as const, failure: Exit.findErrorOption(run.exit) }

  if (outcome._tag === 'Failure') {
    if (Option.isNone(outcome.failure)) {
      return fail(
        'The restore stopped on an unexpected error — nothing was restored.',
        'Run the command again; if it keeps failing, report it with sovrium report.',
        [Exit.isFailure(run.exit) ? Cause.pretty(run.exit.cause) : '']
      )
    }
    const failure = outcome.failure.value
    return failure._tag === 'RestoreRefusal'
      ? fail(`${failure.reason} — nothing was restored.`, failure.guidance, failure.detail)
      : fail(
          `Sovrium could not ${failure.action}, and the restore stopped there.`,
          [
            failure.aftermath,
            // Never recommend the flag the operator already gave.
            request.force
              ? "Fix the cause above, then run the same 'sovrium restore' command again."
              : 'Fix the cause above, then run the command again with --force.',
          ]
            .filter((sentence) => sentence !== undefined)
            .join(' '),
          [failure.cause instanceof Error ? failure.cause.message : String(failure.cause)]
        )
  }

  printLine(formatReport(outcome.success, request.projectDirectory))
  outcome.success.warnings.forEach((warning) => printStderr(`Warning: ${warning}`))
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
