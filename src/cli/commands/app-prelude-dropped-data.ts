/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Undo brings the data back: a write the person agreed would drop details is
 * paired with a copy of their values, kept beside the version of the
 * configuration the write replaced; undoing that write restores the version,
 * waits for the running app to take it, and puts the values back.
 *
 * The copy is taken from the database the app runs on, before the file is
 * written (the running app drops the column only once it reloads). It lives in
 * the config history as `<version>.data.json`, pruned with its version, inside
 * the app's data directory: nowhere git keeps. What an undo cannot bring back:
 * values when no app is running to recreate the detail (they stay in the copy
 * until the next undo of that version), a kind of thing removed whole, records
 * deleted since, and files of an attachment detail.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { Effect } from 'effect'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { findFieldRemovalsOnDestructiveTables } from '@/domain/models/app/tables/destructive-change-validation'
import { defaultLockDir } from '@/domain/models/process-env/data-dir'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import {
  copyDroppedData,
  restoreDroppedData,
  type DroppedDataCopy,
} from '@/infrastructure/database/dropped-data-copy'
import { appDatabaseEnv } from './app-prelude-record-counts'
import { dataCopyFileOf } from './config-history-copy'
import { restoreSnapshot, type RestorableSnapshot } from './config-history-undo'
import { historyDir, listVersionNames } from './config-snapshot-history'
import { loadConfigGraph } from './mcp-config-graph'
import { observeRunningApp, awaitTaken, type RunningApp } from './mcp-config-write-await-live'
import type { ConfigWriteContext } from './mcp-config-write'
import type { ConfigGraphOverlay } from '@/infrastructure/config'

type Env = Readonly<Record<string, string | undefined>>

const envOf = (context: Readonly<ConfigWriteContext>): Env => context.env ?? process.env

/** The database the app reads, or `undefined` when its settings name none Sovrium reads. */
const databaseOf = async (context: Readonly<ConfigWriteContext>) => {
  try {
    return parseDatabaseDialectConfig(await appDatabaseEnv(context.projectDir, envOf(context)))
  } catch {
    return undefined
  }
}

/**
 * Before an acknowledged write that drops details: copy their values beside
 * the newest version of the history, the one holding the configuration as it
 * is now and the one an undo restores. A write not acknowledged as a data
 * loss drops nothing, and copies nothing.
 */
export const copyBeforeDrop = async (
  context: Readonly<ConfigWriteContext>,
  overlay: ConfigGraphOverlay,
  request: { readonly acknowledgeDataLoss?: boolean | undefined }
): Promise<void> => {
  if (request.acknowledgeDataLoss !== true) return
  const [before, candidate] = await Promise.all([
    loadConfigGraph(context.configPath, undefined, context.env).catch(() => undefined),
    loadConfigGraph(context.configPath, overlay, context.env).catch(() => undefined),
  ])
  if (before === undefined || candidate === undefined) return
  const targets = findFieldRemovalsOnDestructiveTables(before.parsed, candidate.parsed).map(
    ({ table, fields }) => ({ table, columns: fields })
  )
  if (targets.length === 0) return
  const config = await databaseOf(context)
  if (config === undefined) return
  const dir = historyDir(envOf(context))
  const version = (await listVersionNames(dir)).at(-1)
  if (version === undefined) return
  const copies = await Effect.runPromise(copyDroppedData(config, targets))
  if (copies.length === 0) return
  await writeFile(dataCopyFileOf(dir, version), `${JSON.stringify(copies)}\n`, { mode: 0o600 })
}

/** The copy kept beside `version`, or none. */
const copyOf = async (dir: string, version: string): Promise<readonly DroppedDataCopy[]> => {
  const text = await readFile(dataCopyFileOf(dir, version), 'utf-8').catch(() => undefined)
  if (text === undefined) return []
  const parsed = parseJsonOr(text, [])
  return Array.isArray(parsed) ? (parsed as readonly DroppedDataCopy[]) : []
}

/** The running app an undo waits for, observed before the files are restored. */
const observeBeforeUndo = (
  context: Readonly<ConfigWriteContext>
): Promise<RunningApp | undefined> => {
  const env = envOf(context)
  return observeRunningApp(context.configPath, env['SOVRIUM_LOCK_DIR'] || defaultLockDir(env))
}

/**
 * After an undo restored `version`: once the running app took it, put back
 * the values its copy holds. Answers how many records got values back, or
 * `undefined` when the version holds no copy.
 */
const restoreAfterUndo = async (
  context: Readonly<ConfigWriteContext>,
  version: string,
  running: RunningApp | undefined
): Promise<number | undefined> => {
  const copies = await copyOf(historyDir(envOf(context)), version)
  if (copies.length === 0) return undefined
  if (running === undefined || (await awaitTaken(running)) !== 'taken') return 0
  const config = await databaseOf(context)
  return config === undefined ? 0 : Effect.runPromise(restoreDroppedData(config, copies))
}

/**
 * Undo: put `snapshot`'s files back, then, once the running app took them,
 * the values its version's copy holds. Answers why it stopped, or what an undo
 * reports: the version, the files it changed, and how many records got values
 * back when the version holds a copy.
 */
export const restoreWithData = async (
  context: Readonly<ConfigWriteContext>,
  rootDir: string,
  snapshot: Readonly<RestorableSnapshot>
): Promise<
  | string
  | {
      readonly snapshot: string
      readonly files: readonly string[]
      readonly restoredRecords?: number
    }
> => {
  const running = await observeBeforeUndo(context)
  const stopped = await restoreSnapshot(rootDir, snapshot)
  if (stopped !== undefined) return stopped
  const records = await restoreAfterUndo(context, snapshot.name, running)
  return {
    snapshot: snapshot.name,
    files: snapshot.files,
    ...(records === undefined ? {} : { restoredRecords: records }),
  }
}
