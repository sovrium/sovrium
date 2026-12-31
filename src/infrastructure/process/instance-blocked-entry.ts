/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { constants as fsConstants, type Dir } from 'node:fs'
import { access, lstat, opendir } from 'node:fs/promises'
import { join } from 'node:path'

/** An entry a removal could not take away, and the uid that owns it. */
export interface BlockedEntry {
  readonly path: string
  readonly uid: number
}

/** The most entries the search reads before it gives up. */
export const ENTRY_READ_BOUND = 10_000

/** What the search found: the blocking entry, nothing, or its bound reached first. */
export type BlockedEntrySearch = BlockedEntry | 'bound' | undefined

/** One entry of a folder, as the search reads it. */
export interface TreeEntry {
  readonly name: string
  readonly isDirectory: boolean
}

/** How the search reads the tree: the filesystem in production, a stand-in in a unit test. */
export interface TreeReader {
  /** At most `limit` entries of `dir`; none when it cannot be read. */
  readonly entries: (dir: string, limit: number) => Promise<readonly TreeEntry[]>
  /** Whether the agent may write into `dir`, so unlink its entries. */
  readonly writable: (dir: string) => Promise<boolean>
  /** The uid owning `path`; `undefined` when it cannot be read. */
  readonly owner: (path: string) => Promise<number | undefined>
}

/** The next entries of an open folder, up to `limit`, one read at a time. */
const nextEntries = async (handle: Dir, limit: number): Promise<readonly TreeEntry[]> => {
  if (limit <= 0) return []
  const entry = await handle.read()
  if (entry === null) return []
  const here = { name: entry.name, isDirectory: entry.isDirectory() }
  return [here, ...(await nextEntries(handle, limit - 1))]
}

/** Read `dir` entry by entry, stopping at `limit`: a huge folder is never read whole. */
const readEntries = async (dir: string, limit: number): Promise<readonly TreeEntry[]> => {
  const handle = await opendir(dir).catch(() => undefined)
  if (handle === undefined) return []
  try {
    return await nextEntries(handle, limit)
  } catch {
    return []
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/** The filesystem, as the search reads it. */
export const fsTreeReader: TreeReader = {
  entries: readEntries,
  writable: (dir) =>
    access(dir, fsConstants.W_OK | fsConstants.X_OK).then(
      () => true,
      () => false
    ),
  owner: (path) =>
    lstat(path).then(
      (stats) => stats.uid,
      () => undefined
    ),
}

/**
 * The first entry left under `dir` whose folder the agent may not write into,
 * so may not unlink, read depth first. `undefined` when there is none or the
 * tree cannot be read; `'bound'` once `bound` entries were read without
 * finding one. Never rejects.
 */
export const blockedEntryOf = async (
  dir: string,
  reader: TreeReader = fsTreeReader,
  bound: number = ENTRY_READ_BOUND
): Promise<BlockedEntrySearch> => {
  const left = { count: bound }
  const search = async (folder: string): Promise<BlockedEntrySearch> => {
    if (left.count <= 0) return 'bound'
    // One more than the budget, to tell a folder that ends at it from one that goes on.
    const entries = await reader.entries(folder, left.count + 1)
    if (entries.length > left.count) return 'bound'
    left.count -= entries.length
    if (entries.length === 0) return undefined
    if (!(await reader.writable(folder))) {
      const path = join(folder, entries[0]?.name ?? '')
      const uid = await reader.owner(path)
      return uid === undefined ? undefined : { path, uid }
    }
    return entries
      .filter((entry) => entry.isDirectory)
      .reduce<Promise<BlockedEntrySearch>>(
        async (found, entry) => (await found) ?? search(join(folder, entry.name)),
        Promise.resolve(undefined)
      )
  }
  return search(dir)
}

/**
 * The message of a purge that failed: the blocking entry and its owner when
 * the search found it, else the removal's own message (`removal`), said to be
 * past the search's reach when the bound stopped it.
 */
export const purgeFailureMessage = (
  removal: string,
  cause: string,
  search: BlockedEntrySearch
): string => {
  if (search === 'bound') {
    return `${removal} (no entry blocking the removal among the first ${ENTRY_READ_BOUND.toLocaleString('en-US')} read)`
  }
  if (search === undefined) return removal
  return `could not remove ${search.path} (owned by uid ${String(search.uid)}): ${cause}`
}
