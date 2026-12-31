/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium history [config] [--json]`, `sovrium history diff <from> [<to>]`
 * and `sovrium history restore <version> [config] [--dry-run]`.
 *
 * Every config a CLI server applied is kept in `<dataDir>/history/`; this verb
 * lists those versions, compares two of them, and writes one back into the
 * project. It runs on the host, reads and writes files, and starts or contacts
 * no server: a running server learns of a restore through the file, by its
 * `--watch` watcher or by `sovrium reload`. Nothing here is reachable over
 * HTTP, from the operator console or from an MCP tool.
 */

import { dirname, resolve } from 'node:path'
import { Data, Effect, Option } from 'effect'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { CliExit, fromAsyncValue, type CliStop, type CommandArgs } from '@/cli/runtime/run-command'
import { printLine } from '@/infrastructure/logging/cli-output'
import { getSovriumVersionSync } from '@/infrastructure/process/version'
import {
  currentFlags,
  readKeptVersions,
  relativeGraphFiles,
  type KeptVersion,
} from './config-history-store'
import { formatRecordedAt, jsonOut, printable, resolveVersionRef } from './config-history-versions'
import { historyDir, historyLimit } from './config-snapshot-history'

const USAGE = [
  'Usage:',
  '  sovrium history [config] [--json]',
  '  sovrium history diff <from> [<to>] [--json]',
  '  sovrium history restore <version> [config] [--dry-run]',
].join('\n')

/** The history could not be read at all. */
export class HistoryUnreadable extends Data.TaggedError('HistoryUnreadable')<{
  readonly cause: unknown
}> {}

/** A stop with one `Error:` sentence, and the rows under it. */
export const historyRefusal = (sentence: string, rows: readonly string[] = []): CliExit =>
  new CliExit({
    code: 1,
    stderr: [`Error: ${sentence}`, ...rows.map((row) => `  ${row}`)]
      .map((line) => printable(line))
      .join('\n'),
  })

/** Print one line a person reads, through the one printer for text read from disk. */
export const say = (line: string): void => printLine(printable(line))

/** Every kept version, newest first; an unreadable history stops the command. */
export const keptVersions: Effect.Effect<readonly KeptVersion[], CliStop> = Effect.tryPromise({
  try: () => readKeptVersions(),
  catch: (cause) => new HistoryUnreadable({ cause }),
}).pipe(
  Effect.tapCause((cause) => Effect.logDebug('config history unreadable', cause)),
  Effect.catchTag('HistoryUnreadable', (failure) =>
    Effect.fail(
      historyRefusal(
        `The config history in ${historyDir()} could not be read: ${String(failure.cause)}`
      )
    )
  )
)

/**
 * The version `ref` names, or the refusal it earns: an unknown name, or a
 * prefix several versions share (listed, one per line).
 */
export const pickVersion = (
  ref: string,
  versions: readonly KeptVersion[]
): Effect.Effect<KeptVersion & { readonly number: number }, CliStop> => {
  const match = resolveVersionRef(ref, versions)
  if (match.kind === 'ambiguous') {
    return Effect.fail(historyRefusal(`"${ref}" matches several versions:`, match.names))
  }
  const version = match.kind === 'found' ? versions[match.index] : undefined
  if (match.kind === 'unknown' || version === undefined) {
    return Effect.fail(
      historyRefusal(
        `No config version matches "${ref}". Run sovrium history to see the versions kept.`
      )
    )
  }
  return Effect.succeed({ ...version, number: match.index + 1 })
}

/** The config file the operator named, or the one `start` would find; `undefined` when none. */
export const findConfigFile = (
  named: string | undefined
): Effect.Effect<string | undefined, CliStop> =>
  named !== undefined
    ? Effect.succeed(resolve(named))
    : fromAsyncValue(async () => {
        const { discoverDefaultConfigFile } = await lazyImportSchema()
        const found = await discoverDefaultConfigFile(process.cwd())
        return found === undefined ? undefined : resolve(found)
      })

/** The project's graph did not load. */
class GraphUnreadable extends Data.TaggedError('GraphUnreadable')<{ readonly cause: unknown }> {}

/**
 * The project's graph files, relative to its directory, or `undefined` when the
 * graph does not load. Swallowed on purpose: a project whose config is broken
 * still has a history to list and to restore from, and only the `current` mark
 * is then decided on the version's own files.
 */
export const projectGraph = (configFile: string): Effect.Effect<readonly string[] | undefined> =>
  Effect.tryPromise({
    try: async () => {
      const { collectConfigGraphFiles } = await lazyImportSchema()
      return relativeGraphFiles(dirname(configFile), await collectConfigGraphFiles(configFile))
    },
    catch: (cause) => new GraphUnreadable({ cause }),
  }).pipe(
    Effect.tapCause((cause) => Effect.logDebug('project config graph unreadable', cause)),
    Effect.option,
    Effect.map(Option.getOrUndefined)
  )

/** The quoted note and the `current` mark that end a list line. */
const lineTail = (version: KeptVersion, current: boolean): string =>
  [version.message === null ? '' : `"${version.message}"`, current ? 'current' : '']
    .filter((part) => part !== '')
    .join('  ')

/** The list a person reads: one aligned line per version, newest first. */
const listLines = (versions: readonly KeptVersion[], current: readonly boolean[]) => {
  const numberWidth = String(versions.length).length
  const sourceWidth = Math.max(...versions.map((version) => version.source.length))
  return versions.map((version, index) =>
    [
      String(index + 1).padStart(numberWidth),
      formatRecordedAt(version.recordedAt),
      version.hash,
      version.source.padEnd(sourceWidth),
      lineTail(version, current[index] === true),
    ]
      .join('  ')
      .trimEnd()
  )
}

/** The `--json` document: the `sovrium-config-history` envelope, version 1. */
const historyDocument = (versions: readonly KeptVersion[], current: readonly boolean[]) => ({
  format: 'sovrium-config-history',
  schemaVersion: 1,
  engine: getSovriumVersionSync(),
  directory: historyDir(),
  limit: historyLimit(),
  versions: versions.map((version, index) => ({
    number: index + 1,
    name: version.name,
    hash: version.hash,
    recordedAt: version.recordedAt ?? null,
    source: version.source,
    message: version.message,
    root: version.root ?? null,
    files: version.files,
    current: current[index] === true,
  })),
})

const EMPTY_HISTORY =
  'No config versions are kept yet. Sovrium records one each time a server starts or applies a configuration.'

/** `sovrium history [config] [--json]`. */
const listHistory = (configArg: string | undefined, json: boolean) =>
  Effect.gen(function* () {
    const versions = yield* keptVersions
    const configFile = yield* findConfigFile(configArg)
    const graph = configFile === undefined ? undefined : yield* projectGraph(configFile)
    const current =
      configFile === undefined
        ? versions.map(() => false)
        : yield* fromAsyncValue(() => currentFlags(versions, dirname(configFile), graph))
    if (json) return printLine(jsonOut(historyDocument(versions, current)))
    if (versions.length === 0) return say(EMPTY_HISTORY)
    say(`Config versions kept in ${historyDir()}, newest first:`)
    say('')
    listLines(versions, current).forEach((line) => say(`  ${line}`))
  })

/** Handle `sovrium history …`. */
export const handleHistoryCommand = (args: CommandArgs): Effect.Effect<void, CliStop> =>
  Effect.gen(function* () {
    const [first, second, third] = args.positionalArgs ?? []
    if (first === 'diff') {
      if (second === undefined) return yield* new CliExit({ code: 2, stderr: USAGE })
      const { historyDiff } = yield* fromAsyncValue(() => import('./history-diff'))
      return yield* historyDiff(second, third, args.json === true)
    }
    if (first === 'restore') {
      if (second === undefined) return yield* new CliExit({ code: 2, stderr: USAGE })
      const { historyRestore } = yield* fromAsyncValue(() => import('./history-restore'))
      return yield* historyRestore(second, third, args.dryRun === true)
    }
    return yield* listHistory(first, args.json === true)
  })
