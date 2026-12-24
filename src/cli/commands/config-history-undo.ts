/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stdio config tools' undo (`_config_undo`): find the most recent snapshot
 * in the config history whose files differ from the project's, and copy it
 * back. The history itself is written by `config-snapshot-history.ts`.
 *
 * It takes the rules `sovrium history restore` takes. Only folders named like a
 * version are snapshots. A snapshot holding a link, a special file, or a copy
 * that cannot be read is refused, naming it: an unreadable copy never makes
 * undo delete the project's file. Bytes are compared and copied, never text.
 * Every destination is checked first (absent, or a plain file with one link,
 * reached through no link), then the files are written one at a time through a
 * temporary file renamed over the original. Undo never deletes a project file.
 */

import { readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { namesComparedAt } from '@/infrastructure/filesystem/name-comparison'
import { readRegularFile } from './config-history-copy'
import { bytesEqual } from './config-history-versions'
import { listVersionNames, historyDir } from './config-snapshot-history'
import { checkDestination, writeSequentially } from './history-restore-write'
import { isSharedVersionFile, versionListedFolders } from './history-shared-files'
import { isSameFile } from './mcp-config-write-target'
import type { ConfigGraphOverlay } from '@/infrastructure/config'

/** A snapshot's walk: its plain files, and what it holds that undo will not copy. */
interface SnapshotTree {
  readonly files: readonly string[]
  readonly refused: readonly string[]
}

/** Walk a snapshot without following a link; a link or special file is refused. */
const walkSnapshot = async (dir: string, prefix = ''): Promise<SnapshotTree> => {
  const entries = await readdir(join(dir, prefix), { withFileTypes: true }).catch(() => [])
  const parts = await Promise.all(
    entries.map(async (entry): Promise<SnapshotTree> => {
      const path = prefix === '' ? entry.name : join(prefix, entry.name)
      if (entry.isDirectory()) return walkSnapshot(dir, path)
      return entry.isFile() ? { files: [path], refused: [] } : { files: [], refused: [path] }
    })
  )
  return {
    files: parts.flatMap((part) => part.files),
    refused: parts.flatMap((part) => part.refused),
  }
}

/** A snapshot, its directory, what it would change if restored, and why undo refuses it. */
export interface RestorableSnapshot {
  readonly name: string
  readonly directory: string
  /** Project-relative paths whose bytes differ from the snapshot's. */
  readonly files: readonly string[]
  /** Project-relative paths of every file of the app's own it holds. */
  readonly held: readonly string[]
  /** The sentence undo refuses with, when it does. */
  readonly refusal?: string
}

/** The snapshot's files that differ from the project's, and the first copy it cannot read. */
const compareSnapshot = async (
  rootDir: string,
  directory: string,
  files: readonly string[]
): Promise<{ readonly differing: readonly string[]; readonly unreadable?: string }> => {
  const verdicts = await Promise.all(
    files.map(async (file) => {
      const stored = await readRegularFile(join(directory, file))
      if (stored === undefined) return { file, unreadable: true }
      const same = bytesEqual(stored, await readRegularFile(join(rootDir, file)))
      return { file, unreadable: false, same }
    })
  )
  const unreadable = verdicts.find((verdict) => verdict.unreadable)?.file
  return {
    differing: verdicts.filter((verdict) => verdict.unreadable || !verdict.same).map((v) => v.file),
    ...(unreadable === undefined ? {} : { unreadable }),
  }
}

/** Why undo refuses this snapshot, if it does, judged before anything is written. */
const refusalOf = async (
  rootDir: string,
  tree: SnapshotTree,
  compared: { readonly differing: readonly string[]; readonly unreadable?: string }
): Promise<string | undefined> => {
  const held = tree.refused[0]
  if (held !== undefined) {
    return `Refused: the snapshot holds a link or a special file (${held}); undo copies plain files only. Nothing was undone.`
  }
  if (compared.unreadable !== undefined) {
    return `Refused: the snapshot's copy of ${compared.unreadable} could not be read. Nothing was undone, and no project file was deleted.`
  }
  for (const file of compared.differing.toSorted()) {
    const verdict = await checkDestination(rootDir, file)
    if (verdict.kind === 'link') {
      return `Refused: undo would write through a link (${verdict.path}); it writes plain files only. Nothing was undone.`
    }
    if (verdict.kind === 'not-plain') {
      return `Refused: undo would replace ${file}, which is not a plain file. Nothing was undone.`
    }
    if (verdict.kind === 'foreign') {
      return `Refused: undo would replace ${file}, which belongs to another account. Nothing was undone.`
    }
  }
  return undefined
}

/**
 * The snapshot without its copies of shared files (`shared/<folder>/…` of a
 * folder its root lists): undo writes the app's own files only, and a shared
 * file belongs to every app that lists its folder.
 */
const withoutSharedCopies = async (
  directory: string,
  rootFile: string | undefined,
  tree: SnapshotTree
): Promise<SnapshotTree> => {
  const folders = await versionListedFolders(directory, rootFile)
  if (folders.length === 0) return tree
  return {
    files: tree.files.filter((file) => !isSharedVersionFile(folders, file)),
    refused: tree.refused.filter((file) => !isSharedVersionFile(folders, file)),
  }
}

/**
 * The most recent snapshot whose files DIFFER from what is on disk.
 *
 * The one decision undo has to make: a snapshot holding exactly what is
 * already on disk is not a way back from anything, so skipping it is also what
 * stops an undo loop ping-ponging forever. A snapshot undo cannot copy safely
 * is answered with its refusal rather than skipped, so the caller is told why.
 *
 * @param rootDir - The directory the snapshot's relative paths are anchored to
 * @param dir - The history folder of the app, where its writes keep their versions
 * @public
 */
export const findRestorableSnapshot = async (
  rootDir: string,
  rootFile?: string,
  dir: string = historyDir()
): Promise<RestorableSnapshot | undefined> => {
  // Sequential on purpose: the answer is almost always the first candidate.
  for (const name of (await listVersionNames(dir)).toReversed()) {
    const directory = join(dir, name)
    const tree = await withoutSharedCopies(directory, rootFile, await walkSnapshot(directory))
    const compared = await compareSnapshot(rootDir, directory, tree.files)
    if (compared.differing.length > 0 || tree.refused.length > 0) {
      const refusal = await refusalOf(rootDir, tree, compared)
      return {
        name,
        directory,
        files: compared.differing,
        held: tree.files,
        ...(refusal ? { refusal } : {}),
      }
    }
  }
  return undefined
}

/**
 * Copy a snapshot's differing files back over the project, one at a time in
 * path order, each through a temporary file renamed over the original. Answers
 * why it stopped, when it did.
 *
 * @public
 */
export const restoreSnapshot = async (
  rootDir: string,
  snapshot: Readonly<RestorableSnapshot>
): Promise<string | undefined> => {
  const outcome = await writeSequentially(snapshot.directory, rootDir, snapshot.files)
  return outcome.failure === undefined
    ? undefined
    : `Undo stopped part way: ${outcome.failure}. Written: ${outcome.written.join(', ') || 'none'}. Not written: ${outcome.notWritten.join(', ')}.`
}

/**
 * The project as the snapshot would leave it, as an overlay: each differing
 * file's snapshot copy in place of the file it would replace, whichever way the
 * config names it, nothing for the others. What undo judges before it writes a
 * byte.
 *
 * @public
 */
export const snapshotOverlay = async (
  rootDir: string,
  snapshot: Readonly<RestorableSnapshot>
): Promise<ConfigGraphOverlay> => {
  const copies = await Promise.all(
    snapshot.files.map(async (file) => {
      const stored = await readRegularFile(join(snapshot.directory, file))
      const at = await landingPathOf(resolve(rootDir, file))
      return {
        at,
        compared: await namesComparedAt(dirname(at)),
        content: stored === undefined ? undefined : new TextDecoder().decode(stored),
      }
    })
  )
  return (_named, landing) =>
    copies.find(({ at, compared }) => isSameFile(landing, at, compared))?.content
}
