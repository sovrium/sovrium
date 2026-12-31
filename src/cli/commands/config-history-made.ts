/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files requests created in a project: each one's path from the folder of
 * the root config, with the digest of what a request last wrote there.
 *
 * They are the only files a going back may take away: a file with no
 * record here is the person's own and stays, even when nothing names it any
 * more. The record is kept in the config history (`<dataDir>/history/`), beside
 * the versions, each of which keeps the record as it was when it was made.
 */

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, rename, rm, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import {
  ensurePrivateDirectory,
  PRIVATE_FILE_MODE,
} from '@/infrastructure/filesystem/private-modes'
import { readRegularFile } from './config-history-copy'
import { madeFilesOf, type MadeFiles } from './config-history-versions'

/** Named unlike a version, so nothing that lists or prunes versions takes it for one. */
const RECORD = 'created.json'

/** The digest a file a request wrote is recognised by. */
export const digestOfText = (text: string): string =>
  createHash('sha256').update(text, 'utf-8').digest('hex')

/**
 * What a project is recorded under: where it stands from the history, so a
 * folder moved with its data keeps its record, and two apps sharing one data
 * folder do not share one.
 */
const projectKey = async (dir: string, rootDir: string): Promise<string> => {
  const [from, to] = await Promise.all([landingPathOf(dir), landingPathOf(rootDir)])
  return relative(from, to).split(sep).join('/')
}

const readAll = async (dir: string): Promise<Readonly<Record<string, unknown>>> => {
  const bytes = await readRegularFile(join(dir, RECORD))
  return (bytes === undefined ? undefined : parseJsonRecord(new TextDecoder().decode(bytes))) ?? {}
}

/** The files requests created in the project at `rootDir`, as the history in `dir` records them. */
export const readMadeFiles = async (dir: string, rootDir: string): Promise<MadeFiles> =>
  madeFilesOf((await readAll(dir))[await projectKey(dir, rootDir)]) ?? {}

/** Whether two records name the same files with the same digests. */
export const sameMadeFiles = (one: MadeFiles, other: MadeFiles): boolean => {
  const [paths, others] = [Object.keys(one), Object.keys(other)]
  return paths.length === others.length && paths.every((path) => one[path] === other[path])
}

/** Record `made` as the files requests created in the project at `rootDir`; nothing is written when it already says so. */
export const saveMadeFiles = async (
  dir: string,
  rootDir: string,
  made: MadeFiles
): Promise<void> => {
  const [all, key] = await Promise.all([readAll(dir), projectKey(dir, rootDir)])
  if (sameMadeFiles(madeFilesOf(all[key]) ?? {}, made)) return
  ensurePrivateDirectory(dir)
  const temporary = join(dir, `${RECORD}.${String(process.pid)}.${String(Date.now())}`)
  try {
    await writeFile(temporary, `${JSON.stringify({ ...all, [key]: made }, null, 2)}\n`, {
      encoding: 'utf-8',
      mode: PRIVATE_FILE_MODE,
    })
    await chmod(temporary, PRIVATE_FILE_MODE)
    await rename(temporary, join(dir, RECORD))
  } finally {
    await rm(temporary, { force: true })
  }
}

/** One file of a change, by its path from the root config's folder. */
interface MadeChange {
  readonly path: string
  /** What the file is to hold; nothing when it is taken away. */
  readonly after: string | undefined
  /** Whether the change creates it for a request. */
  readonly creates: boolean
}

/**
 * The record once `changes` have landed: each file they create joins it, each
 * one they take away leaves it, one it holds keeps the digest of its new text.
 * A file gone from `rootDir` since is no longer in it: one of that name put
 * there later is somebody else's.
 */
export const madeAfter = (
  made: MadeFiles,
  changes: readonly MadeChange[],
  rootDir: string
): MadeFiles => {
  const changed = new Map(changes.map((change) => [change.path, change] as const))
  const kept = Object.entries(made).filter(
    ([path]) => !changed.has(path) && existsSync(join(rootDir, path))
  )
  const written = changes.flatMap(({ path, after, creates }) =>
    after !== undefined && (creates || made[path] !== undefined)
      ? [[path, digestOfText(after)] as const]
      : []
  )
  return Object.fromEntries([...kept, ...written])
}

/**
 * The files requests created since a state of the project: those `now` records
 * and that state neither recorded nor held.
 */
export const madeSince = (
  now: MadeFiles,
  then: { readonly made: MadeFiles; readonly files: readonly string[] }
): readonly string[] =>
  Object.keys(now)
    .filter((path) => then.made[path] === undefined && !then.files.includes(path))
    .toSorted()
