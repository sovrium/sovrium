/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Going back that does not require git.
 *
 * A person who asks an AI to change their app and gets a worse app needs to go
 * back. Many of them have no git, no account anywhere, and no idea what a
 * commit is — so the engine keeps the history itself: every config a CLI
 * server APPLIES (the one it boots, and every one a reload accepts, with or
 * without `--watch`) is copied whole into
 * `<dataDir>/history/<ISO-timestamp>-<configHash>/`, at the relative paths it
 * occupies in the project, with a `<name>.json` record beside it saying where
 * it came from. `sovrium history` lists, compares and restores them.
 *
 * ### Three decisions, each of which is the feature
 *
 * - **The boot counts.** Without a snapshot at boot, the history after one edit
 *   holds exactly one entry — the state the user is trying to leave — and
 *   a restore has nowhere to go.
 * - **Accepted configs only.** This is a list of configs that SERVED, not of
 *   configs that were attempted. An entry that never booted would be a
 *   restore that breaks the app, which is the one thing a restore may not be.
 * - **The whole graph, not the edited file.** A restore is then a directory
 *   copy rather than a merge, and a restore that has to merge is a restore that
 *   can half-fail.
 *
 * ### Two writers, and the second one changes no rule
 *
 * `_config_write_file` (ADR-022 A8 surface 10) snapshots the PRE-write state
 * before it touches a byte. Left to the watcher alone, the "accepted configs
 * only" rule above makes a restore unreachable for the exact case that surface exists
 * to serve — an AI editing a project with NO server running, where nothing ever
 * reaches "accepted" and the history stays empty. So a second caller applies the
 * first rule, and the rule itself is not weakened.
 *
 * It does not double up, because {@link snapshotConfigGraphIfChanged} is a
 * NO-OP when the newest existing snapshot already holds byte-identical files:
 *
 * - **A `--watch` server is running.** It snapshotted the config it is serving,
 *   which IS the pre-write state, so the write tool finds it identical and
 *   skips; the watcher then snapshots the newly accepted config. `[pre, post]`.
 * - **Nothing is running.** Nobody else snapshots, so the write tool records the
 *   pre-write state. `[pre]`, with the post-write bytes only on disk.
 */

import { readFile, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { resolveHistoryLimit } from '@/domain/models/process-env/config-history'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { ensurePrivateDirectory } from '@/infrastructure/filesystem/private-modes'
import { printJournalWarning } from '@/infrastructure/logging/cli-output'
import {
  INCOMING_PREFIX,
  placeIncoming,
  readGraphFiles,
  sweepIncoming,
  readRegularFile,
  dataCopyFileOf,
  recordFileOf,
  snapshotRelativePath,
  tooLarge,
  writeGraphFiles,
  writeRecord,
  type GraphFile,
} from './config-history-copy'
import { readMadeFiles, sameMadeFiles } from './config-history-made'
import {
  HISTORY_SIZE_WARNING,
  bytesEqual,
  graphHash,
  isVersionName,
  parseVersionRecord,
  planPrune,
  versionNameAt,
  type VersionLabel,
  type VersionRecord,
} from './config-history-versions'

/** Where a snapshot's bytes and its history come from, beyond the graph's files. */
export interface SnapshotSource {
  /** Bytes already read, by absolute path, recorded instead of the disk's. */
  readonly captured?: ReadonlyMap<string, Uint8Array> | undefined
  /** The history directory; the process's own by default. */
  readonly dir?: string | undefined
}

/** The journal tag every history warning is printed under. */
const HISTORY_TAG = 'history'

/**
 * Whether this process already said its `SOVRIUM_CONFIG_HISTORY_LIMIT` is
 * unusable. A server records on every accepted reload, and one bad value is
 * one warning, not one per save.
 */
let limitWarned = false

/**
 * How many versions are kept: `SOVRIUM_CONFIG_HISTORY_LIMIT`, twenty by
 * default. Twenty is far more than the handful of steps anyone retraces by
 * hand, and a cap has to exist at all because `--watch` records every accepted
 * save, so an afternoon of editing is hundreds of them.
 *
 * @public
 */
export const historyLimit = (): number => {
  const { limit, warning } = resolveHistoryLimit(process.env)
  if (warning !== undefined && !limitWarned) {
    limitWarned = true
    printJournalWarning(HISTORY_TAG, warning)
  }
  return limit
}

/**
 * Where the config history is kept: `<dataDir>/history`, the data directory
 * `env` names (the process's own by default; one app's, in the several-apps form).
 */
export const historyDir = (
  env: Readonly<Record<string, string | undefined>> = process.env
): string => join(parseDataDir(env), 'history')

/**
 * The versions the history keeps, OLDEST first (the names sort
 * chronologically). Only directories named like a version count: anything
 * else under `history/` is left alone by the writer, the pruner and the list.
 *
 * @public
 */
export const listVersionNames = async (dir: string = historyDir()): Promise<readonly string[]> => {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isDirectory() && isVersionName(entry.name))
    .map((entry) => entry.name)
    .toSorted()
}

/** The record of one version; nothing when it has none that reads. */
export const recordOfVersion = async (
  dir: string,
  name: string
): Promise<VersionRecord | undefined> => {
  const text = await readFile(recordFileOf(dir, name), 'utf-8').catch(() => undefined)
  const parsed = text === undefined ? undefined : parseJsonText(text)
  return parsed === undefined ? undefined : parseVersionRecord(parsed)
}

/** The newest version a restore recorded (`before-restore`), by its record. */
const newestBeforeRestore = async (
  dir: string,
  names: readonly string[]
): Promise<string | undefined> => {
  const sources = await Promise.all(
    names.map(async (name) => (await recordOfVersion(dir, name))?.source)
  )
  return names.filter((_, index) => sources[index] === 'before-restore').at(-1)
}

/**
 * Drop the oldest versions, each with its record, down to the limit, never one
 * in `protect` nor the newest `before-restore` version (see `planPrune`).
 * Answers the names dropped.
 *
 * Prunes the OLDEST, which is the half an assertion on the count alone would
 * miss: a pruner working from the wrong end keeps twenty entries and throws
 * away the one the user is most likely to want.
 *
 * @public
 */
export const pruneHistory = async (
  limit: number,
  protect: ReadonlySet<string> = new Set(),
  dir: string = historyDir()
): Promise<readonly string[]> => {
  const names = await listVersionNames(dir)
  const dropped = planPrune(names, limit, protect, await newestBeforeRestore(dir, names))
  await Promise.all(
    dropped.flatMap((name) => [
      rm(join(dir, name), { recursive: true, force: true }),
      rm(recordFileOf(dir, name), { force: true }),
      rm(dataCopyFileOf(dir, name), { force: true }),
    ])
  )
  return dropped
}

/** Where a version's root sits inside it, relative to the project. */
const rootInVersion = async (rootFile: string): Promise<string> =>
  (await snapshotRelativePath(rootFile, rootFile)) ?? relative(dirname(rootFile), rootFile)

/**
 * Write one version so it appears whole or not at all: the graph's files are
 * copied into `history/.incoming-<pid>-<random>/`, the record is written, and
 * the folder is renamed to the version's name last; a failure removes both.
 * Throws when the history cannot be written; the callers decide what that
 * costs. Answers the version's directory name, whose tail is the hash of the
 * whole graph.
 *
 * @public
 */
export const writeVersion = async (
  rootFile: string,
  files: readonly GraphFile[],
  label: VersionLabel,
  dir: string = historyDir()
): Promise<string> => {
  await sweepIncoming(dir, Date.now())
  const name = versionNameAt(new Date(), graphHash(files))
  const incoming = join(
    dir,
    `${INCOMING_PREFIX}${String(process.pid)}-${Math.random().toString(16).slice(2, 10)}`
  )
  try {
    ensurePrivateDirectory(incoming)
    await writeGraphFiles(incoming, files)
    // The record travels inside the folder, so the version never appears
    // without it; it moves beside the version once the folder is in place.
    const project = dirname(resolve(rootFile))
    await writeRecord(incoming, name, {
      root: await rootInVersion(rootFile),
      label,
      project,
      made: await readMadeFiles(dir, project),
    })
    if (!(await placeIncoming(incoming, join(dir, name)))) return name
    await rename(join(dir, name, `${name}.json`), recordFileOf(dir, name))
  } catch (error) {
    await rm(incoming, { recursive: true, force: true })
    throw error
  }
  return name
}

/**
 * Copy one applied config graph into the history.
 *
 * Never throws and never blocks a boot or a reload: a history that cannot be
 * written is a lost convenience, while a boot that fails because of one is a
 * lost application. Failures are reported once, as a warning, and the server
 * carries on. Nothing is written when the limit is 0, and a graph over 5 MiB
 * is not recorded.
 *
 * Answers the directory NAME it wrote, or `undefined` when it wrote nothing.
 * The watcher ignores that; `_config_write_file` reports it back to its caller,
 * which is how an AI knows which version holds the config before its edit.
 *
 * @param rootFile - The config graph's root file
 * @param files - Every file the graph was read from, root included
 * @param label - Where the version comes from, and the reload's message
 * @param from - `captured`: bytes already read, by absolute path, recorded instead
 *   of the disk's; `dir`: the history directory, the process's own by default
 * @public
 */
export const snapshotConfigGraph = async (
  rootFile: string,
  files: ReadonlyArray<string>,
  label: VersionLabel,
  { captured, dir = historyDir() }: SnapshotSource = {}
): Promise<string | undefined> => {
  try {
    const limit = historyLimit()
    if (limit === 0) return undefined
    const graph = await readGraphFiles(rootFile, files, captured)
    return await recordGraph(rootFile, graph, label, { limit, dir })
  } catch (error) {
    printJournalWarning(
      HISTORY_TAG,
      `Could not record this config in the history, so it cannot be restored later.\n` +
        (error instanceof Error ? error.message : String(error))
    )
    return undefined
  }
}

/** Record a graph a server applied, within the size ceiling, then prune. */
const recordGraph = async (
  rootFile: string,
  graph: readonly GraphFile[],
  label: VersionLabel,
  { limit, dir }: { readonly limit: number; readonly dir: string }
): Promise<string | undefined> => {
  if (tooLarge(graph)) {
    printJournalWarning(HISTORY_TAG, HISTORY_SIZE_WARNING)
    return undefined
  }
  const name = await writeVersion(rootFile, graph, label, dir)
  await pruneHistory(limit, new Set(), dir)
  return name
}

/**
 * The newest version holding every file of `graph` byte for byte, by name;
 * `undefined` when none does. Any version counts, not only the newest.
 *
 * @public
 */
export const versionHoldingAll = async (
  graph: readonly GraphFile[]
): Promise<string | undefined> => {
  for (const name of (await listVersionNames()).toReversed()) {
    if (await versionHolds(name, graph)) return name
  }
  return undefined
}

/**
 * Record what a restore is about to replace, whatever the limit or the size
 * ceiling: those bound what servers record on their own, and the way back
 * from a restore is part of the restore. Throws when it cannot be written, so the restore can
 * refuse before touching a project file. Nothing is pruned here: the restore
 * prunes once its files are written, protecting this record.
 *
 * @public
 */
export const recordReplacedFiles = (
  rootFile: string,
  graph: readonly GraphFile[]
): Promise<string> => writeVersion(rootFile, graph, { source: 'before-restore' })

/**
 * Whether the version `name` holds every file of `graph`, byte for byte.
 *
 * @public
 */
export const versionHolds = async (
  name: string,
  graph: readonly GraphFile[],
  dir: string = historyDir()
): Promise<boolean> => {
  const directory = join(dir, name)
  const verdicts = await Promise.all(
    graph.map(async ({ inProject, bytes }) =>
      bytesEqual(await readRegularFile(join(directory, inProject)), bytes)
    )
  )
  return graph.length > 0 && verdicts.every(Boolean)
}

/** Whether the version `name` recorded the files requests had created as they are recorded now. */
const recordsMadeAsNow = async (rootFile: string, dir: string, name: string): Promise<boolean> =>
  sameMadeFiles(
    (await recordOfVersion(dir, name))?.made ?? {},
    await readMadeFiles(dir, dirname(resolve(rootFile)))
  )

/**
 * Snapshot the graph unless the newest version already holds every file of it,
 * byte for byte, and names the same files as created by requests.
 *
 * The no-op is what lets `_config_write_file` and the watcher both snapshot
 * without the history doubling up — see the header.
 *
 * @public
 */
export const snapshotConfigGraphIfChanged = async (
  rootFile: string,
  files: ReadonlyArray<string>,
  label: VersionLabel,
  { captured, dir = historyDir() }: SnapshotSource = {}
): Promise<string | undefined> => {
  const newest = (await listVersionNames(dir)).at(-1)
  if (newest !== undefined) {
    const graph = await readGraphFiles(rootFile, files, captured).catch(() => [])
    if ((await versionHolds(newest, graph, dir)) && (await recordsMadeAsNow(rootFile, dir, newest)))
      return undefined
  }
  return snapshotConfigGraph(rootFile, files, label, { captured, dir })
}
