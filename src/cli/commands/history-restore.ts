/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium history restore <version> [config] [--dry-run]` — write one kept
 * version back into the project.
 *
 * In this order, and each step that refuses writes nothing: the version is
 * resolved; its root must be the config file's name; it may hold no link; it
 * must still validate with the running binary, exactly as `sovrium validate`
 * would judge it; the files on disk are then recorded as a version of their
 * own (`before-restore`), so the restore can itself be undone; and only the
 * files that differ are written. A file the version does not hold is never
 * deleted. This is the same act as a `cp -R` the operator types, done on the
 * host by the operator's own process: a running server learns of it through
 * the file, by its watcher or by `sovrium reload`.
 */

import { basename, dirname, join } from 'node:path'
import { Effect } from 'effect'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { CliExit, fromAsyncValue, type CliStop } from '@/cli/runtime/run-command'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'
import { readGraphFiles, readRegularFile } from './config-history-copy'
import { splitDiffering, type KeptVersion } from './config-history-store'
import {
  formatRecordedAt,
  parseVersionName,
  printable,
  projectNote,
} from './config-history-versions'
import {
  historyLimit,
  pruneHistory,
  recordReplacedFiles,
  versionHoldingAll,
} from './config-snapshot-history'
import {
  findConfigFile,
  historyRefusal,
  keptVersions,
  pickVersion,
  projectGraph,
  say,
} from './history'
import { checkDestination, writeSequentially, type WriteOutcome } from './history-restore-write'
import {
  isSharedVersionFile,
  versionListedFolders,
  type ListedFolder,
} from './history-shared-files'
import { isTypeScriptRoot } from './history-text-diff'
import { outsideRefs, outsideSafeReport } from './history-version-refs'

/** The checks a version passes before anything is validated or written. */
const shapeRefusal = async (
  ref: string,
  version: KeptVersion,
  configFile: string
): Promise<CliExit | undefined> => {
  const file = basename(configFile)
  if (version.root === undefined) {
    return historyRefusal(
      `Version ${ref} holds no app.ts, app.yaml, app.yml or app.json at its top; nothing was restored.`
    )
  }
  if (version.root !== file) {
    return historyRefusal(
      `Version ${ref} was recorded from ${version.root}, not ${file}; pass that file.`
    )
  }
  const link = version.links[0]
  if (link !== undefined) {
    return historyRefusal(`Version ${ref} holds a link (${link}); restore copies plain files only.`)
  }
  const special = version.specials[0]
  if (special !== undefined) {
    return historyRefusal(
      `Version ${ref} holds ${special}, which is not a plain file; restore copies plain files only.`
    )
  }
  return undefined
}

/**
 * The refusal the first unsafe destination earns, judged only for the files
 * the restore will write: a link on the way, or something other than a plain
 * file with one link where a file goes.
 */
const destinationRefusal = async (
  ref: string,
  projectDir: string,
  files: readonly string[]
): Promise<CliExit | undefined> => {
  for (const file of files.toSorted()) {
    const verdict = await checkDestination(projectDir, file)
    if (verdict.kind === 'link') {
      return historyRefusal(
        `Version ${ref} would write through a link (${verdict.path}); restore writes plain files only.`
      )
    }
    if (verdict.kind === 'not-plain') {
      return historyRefusal(
        `Version ${ref} would replace ${file}, which is not a plain file; nothing was restored.`
      )
    }
    if (verdict.kind === 'foreign') {
      return historyRefusal(
        `Version ${ref} would replace ${file}, which belongs to another account; run the restore as that account.`
      )
    }
  }
  return undefined
}

/** The report of a restore that stopped part way, and the command that puts the project back. */
const partWayStop = (ref: string, configFile: string, undo: Undo, outcome: WriteOutcome): CliExit =>
  new CliExit({
    code: 1,
    stderr: [
      `Error: Restore of version ${ref} stopped part way: ${outcome.failure ?? 'unknown reason'}`,
      `Written: ${outcome.written.length === 0 ? 'none' : outcome.written.join(', ')}`,
      `Not written: ${outcome.notWritten.join(', ')}`,
      ...(undo.hash === undefined
        ? []
        : [`Run sovrium history restore ${undo.hash} ${configFile} to put the project back.`]),
    ]
      .map((line) => printable(line))
      .join('\n'),
  })

/**
 * The version's verdict from the running binary: the report `validate` prints,
 * or `undefined` when it validates. Read from the version's own directory and
 * anchored on the project's config file, so the checks that read project files
 * (assets, skills, seed data) judge the project the restore would leave.
 */
const validationReport = async (
  version: KeptVersion,
  configFile: string
): Promise<readonly string[] | undefined> => {
  const { validateParsedConfig } = await import('./validate')
  try {
    const { parsed, refSources } = await parseAsRestored(version, configFile)
    const outcome = await validateParsedConfig(parsed, refSources, configFile)
    if (outcome.valid) return undefined
    // A value read from a file outside the project is never echoed: such a
    // report names each finding's place and expected type instead.
    return outsideSafeReport(outcome.findings, dirname(configFile), refSources) ?? outcome.report
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
}

/**
 * The config the project will hold after the restore, parsed. A YAML or JSON
 * version is read at the project's own paths, its files standing in for the
 * project's and every other file read from the project, so a `$ref` leaving
 * the version reads the file the project will read. A TypeScript version is
 * run from its own folder, as `sovrium validate` runs a config.
 */
const parseAsRestored = async (
  version: KeptVersion,
  configFile: string
): Promise<{ readonly parsed: unknown; readonly refSources: ReadonlyMap<string, string> }> => {
  const { loadSchemaFromFile, loadSchemaGraphFromFile, collectRefSources } =
    await lazyImportSchema()
  const root = join(version.directory, version.root ?? '')
  const format = detectFormat(root)
  if (format === 'typescript')
    return { parsed: await loadSchemaFromFile(root), refSources: new Map() }
  const projectDir = dirname(configFile)
  const folders = await versionListedFolders(version.directory, version.root)
  const texts = new Map(
    await Promise.all(
      version.files
        .filter((file) => !isSharedVersionFile(folders, file))
        .map(async (file) => {
          const bytes = await readRegularFile(join(version.directory, file))
          return [join(projectDir, file), Buffer.from(bytes ?? []).toString('utf-8')] as const
        })
    )
  )
  const { parseJsonContent, parseYamlContent } =
    await import('@/domain/models/app/app-content-parsing')
  const rootText = texts.get(configFile) ?? ''
  const raw = format === 'json' ? parseJsonContent(rootText) : parseYamlContent(rootText, Bun.YAML)
  const loaded = await loadSchemaGraphFromFile(configFile, {
    readFile: (absolutePath) => texts.get(absolutePath),
  })
  return { parsed: loaded.config, refSources: collectRefSources(raw, projectDir) }
}

/**
 * Say what the restore will not do before it does the rest: the project folder
 * the version was recorded for when it is another one, and, for each `$ref` of
 * the version leaving it, that the restore leaves that file as it is.
 */
const sayRestoreNotes = async (
  ref: string,
  version: KeptVersion,
  projectDir: string,
  folders: readonly ListedFolder[]
): Promise<void> => {
  sayProjectNote(ref, version, projectDir)
  const outside = await outsideRefs(version.directory, version.files, folders)
  outside.forEach((path) =>
    say(
      `Version ${ref} refers to ${path} outside the project; the restore leaves that file as it is now.`
    )
  )
}

/** Name each shared file whose copy in the version differs from it: the restore never writes one. */
const saySharedNotes = (ref: string, paths: readonly string[]): void =>
  paths.forEach((path) =>
    say(
      `Version ${ref} holds another copy of ${path}, from a shared folder other apps may read; the restore leaves that file as it is now.`
    )
  )

/** The version that undoes a restore: its hash, or `undefined` when nothing was on disk. */
interface Undo {
  readonly hash: string | undefined
  /** The version holding what the restore replaced, by its directory name. */
  readonly name?: string
}

/**
 * Record what the restore replaces BEFORE anything is written: the project's
 * graph plus every file the restore will write, as they are on disk. Skipped
 * only when some kept version already holds all of it byte for byte; a record
 * that cannot be written refuses the restore.
 */
const recordWhatItReplaces = (
  configFile: string,
  files: readonly string[]
): Effect.Effect<Undo, CliStop> =>
  Effect.gen(function* () {
    const projectDir = dirname(configFile)
    const graph = (yield* projectGraph(configFile)) ?? []
    const set = yield* fromAsyncValue(() =>
      readGraphFiles(
        configFile,
        [...new Set([...graph, ...files])].map((file) => join(projectDir, file))
      )
    )
    if (set.length === 0) return { hash: undefined }
    const held = yield* fromAsyncValue(() => versionHoldingAll(set))
    if (held !== undefined) return { hash: parseVersionName(held).hash, name: held }
    const recorded = yield* Effect.tryPromise({
      try: () => recordReplacedFiles(configFile, set),
      catch: (cause) =>
        historyRefusal(
          `Could not record the files this restore replaces (${cause instanceof Error ? cause.message : String(cause)}); nothing was restored.`
        ),
    })
    const { hash } = parseVersionName(recorded)
    say(`Recorded the files this restore replaces as version ${hash}; restore it to undo.`)
    if (historyLimit() === 0) say('It is kept although SOVRIUM_CONFIG_HISTORY_LIMIT is 0.')
    return { hash, name: recorded }
  })

const VALIDATION_AT_RESTORE =
  'Validation runs when you restore: restoring a TypeScript config runs it, as sovrium validate and sovrium start would.'

const RELOAD_HINT =
  'A server started with --watch applies it on its own; run sovrium reload to apply it to any other running server.'

/** The config file a restore writes beside, or the refusal for its absence. */
const requireConfigFile = (named: string | undefined): Effect.Effect<string, CliStop> =>
  findConfigFile(named).pipe(
    Effect.filterOrFail(
      (found): found is string => found !== undefined,
      () =>
        historyRefusal(
          `No config file was given, and none was found in ${process.cwd()}; pass the config file to restore into.`
        )
    )
  )

/**
 * Refuse a version that no longer validates. A dry run never runs a TypeScript
 * version, since validating one means running it; answers whether the version
 * is one of those.
 */
const requireValid = (
  ref: string,
  version: KeptVersion,
  configFile: string,
  dryRun: boolean
): Effect.Effect<boolean, CliStop> =>
  Effect.gen(function* () {
    const runsCode = isTypeScriptRoot(version.root)
    if (dryRun && runsCode) return runsCode
    const report = yield* fromAsyncValue(() => validationReport(version, configFile))
    if (report === undefined) return runsCode
    return yield* historyRefusal(
      `Version ${ref} no longer validates with this Sovrium; nothing was restored.`,
      report
    )
  })

/** Say so first when the version was recorded for another project directory. */
const sayProjectNote = (ref: string, version: KeptVersion, projectDir: string): void => {
  const note = projectNote(ref, version.project, projectDir)
  if (note !== undefined) say(note)
}

/**
 * Prune once the files are written, never dropping the version just restored
 * nor the record just made, and name each version dropped. A prune that fails
 * leaves the history longer than the limit until the next writer prunes.
 */
const pruneAfterRestore = async (restored: string, undo: Undo): Promise<void> => {
  const limit = historyLimit()
  const protect = new Set([restored, ...(undo.name === undefined ? [] : [undo.name])])
  const dropped = await pruneHistory(limit, protect).catch((error: unknown) => {
    say(`Could not prune the history: ${error instanceof Error ? error.message : String(error)}`)
    return []
  })
  dropped.forEach((name) => say(`Dropped version ${name} to keep the history at ${String(limit)}.`))
}

/**
 * Restore one version into the project of `configArg`.
 *
 * @public
 */
export const historyRestore = (
  ref: string,
  configArg: string | undefined,
  dryRun: boolean
): Effect.Effect<void, CliStop> =>
  Effect.gen(function* () {
    const version = yield* pickVersion(ref, yield* keptVersions)
    const configFile = yield* requireConfigFile(configArg)
    const refused = yield* fromAsyncValue(() => shapeRefusal(ref, version, configFile))
    if (refused !== undefined) return yield* refused
    const projectDir = dirname(configFile)
    const { files, shared, folders } = yield* fromAsyncValue(() =>
      splitDiffering(version, projectDir)
    )
    if (files.length === 0) {
      saySharedNotes(ref, shared)
      return say(`Nothing to restore: the project already holds version ${ref}.`)
    }
    const unsafe = yield* fromAsyncValue(() => destinationRefusal(ref, projectDir, files))
    if (unsafe !== undefined) return yield* unsafe
    yield* fromAsyncValue(() => sayRestoreNotes(ref, version, projectDir, folders))
    saySharedNotes(ref, shared)
    const runsCode = yield* requireValid(ref, version, configFile, dryRun)
    if (dryRun) {
      say(`Would write ${files.join(', ')}.`)
      return runsCode ? say(VALIDATION_AT_RESTORE) : undefined
    }
    const undo = yield* recordWhatItReplaces(configFile, files)
    return yield* writeThenPrune({ ref, configFile, version, files, undo })
  })

/** Write the version's files, report, and only then prune. */
const writeThenPrune = ({
  ref,
  configFile,
  version,
  files,
  undo,
}: {
  readonly ref: string
  readonly configFile: string
  readonly version: KeptVersion
  readonly files: readonly string[]
  readonly undo: Undo
}): Effect.Effect<void, CliStop> =>
  Effect.gen(function* () {
    const outcome = yield* fromAsyncValue(() =>
      writeSequentially(version.directory, dirname(configFile), files)
    )
    if (outcome.failure !== undefined) return yield* partWayStop(ref, configFile, undo, outcome)
    say(
      `Restored version ${ref} (${formatRecordedAt(version.recordedAt)}): wrote ${outcome.written.join(', ')}.`
    )
    yield* fromAsyncValue(() => pruneAfterRestore(version.name, undo))
    say(RELOAD_HINT)
  })
