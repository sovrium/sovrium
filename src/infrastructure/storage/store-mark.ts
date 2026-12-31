/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The MARK a local store keeps in its folder: a small file at the folder's
 * root, `.sovrium-store`, whose first line is a random id. The store is that
 * id (`local:<id>`), not the path the folder is reached at, so a folder moved,
 * renamed or mounted elsewhere with its files is the same store, and the
 * deletes owed on it still reach them.
 *
 * The mark is created exclusively and whole: of two processes preparing one
 * folder, one writes it and the other reads what it wrote, never a mark still
 * being written. A mark that cannot be read, or whose first line is not an id,
 * makes the folder unusable rather than a new store: a guess would point
 * deletes at the wrong files.
 *
 * The mark is not a file of the store: no listing, count, download, export or
 * sweep sees it, and its name is reserved as a key (`storage-key.ts`).
 */

import { existsSync, readFileSync } from 'node:fs'
import { link, mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { STORE_MARK_NAME } from '@/domain/kernel/identity/storage-key'
import {
  isStoreMark,
  markStoreIdentity,
  recordedStoreIdentity,
  type StoreIdentity,
} from '@/domain/kernel/identity/store-identity'

/** What a folder's mark says: none yet, a store, or a mark that cannot be trusted. */
export type LocalMark =
  | { readonly kind: 'absent' }
  | { readonly kind: 'mark'; readonly identity: StoreIdentity }
  | { readonly kind: 'invalid'; readonly problem: string }

/** The path of the mark of the store kept in `directory`. */
export const storeMarkPath = (directory: string): string => join(directory, STORE_MARK_NAME)

const codeOf = (error: unknown): string | undefined => {
  const code =
    typeof error === 'object' && error !== null
      ? (error as { readonly code?: unknown }).code
      : undefined
  return typeof code === 'string' ? code : undefined
}

/** The mark read from its text: its first line, which must be a store id. */
const markOf = (text: string): LocalMark => {
  const identity = markStoreIdentity((text.split('\n')[0] ?? '').trim())
  return identity === undefined
    ? { kind: 'invalid', problem: 'its first line is not a store id' }
    : { kind: 'mark', identity }
}

/**
 * The mark of the store kept in `directory`, read now. A folder with no mark,
 * or not there yet, has none; a mark that cannot be read, or is not a store
 * id, is `invalid`, with the problem (never the file's content).
 */
export const readLocalMark = (directory: string): LocalMark => {
  const path = storeMarkPath(directory)
  try {
    return markOf(readFileSync(path, 'utf8'))
  } catch (error) {
    const code = codeOf(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'absent' }
    return { kind: 'invalid', problem: `it cannot be read (${code ?? 'unknown error'})` }
  }
}

/** The text of a mark naming `identity` (`local:<id>`). */
export const markText = (identity: string): string =>
  `${identity.slice('local:'.length)}\nThis file names the Sovrium file store kept in this folder. Keep it with the files.\n`

/** Codes of a disk that keeps no hard links: the mark is then created in one exclusive write. */
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'])

/**
 * Create the mark at `path` with `text`, whole or not at all: the text is
 * written under a staging name beside it (reserved as a key, hidden from every
 * listing, swept when left behind), then hard-linked onto the mark's name,
 * which fails with `EEXIST` when a mark is already there. A reader therefore
 * never sees a mark created but not yet written. On a disk with no hard links
 * the mark is created in one exclusive write instead.
 */
const createMarkWhole = async (directory: string, path: string, text: string): Promise<void> => {
  const staged = join(directory, `.sovrium-staging-${crypto.randomUUID()}`)
  await writeFile(staged, text, { flag: 'wx' })
  try {
    await link(staged, path)
  } catch (error) {
    if (!NO_HARD_LINKS.has(codeOf(error) ?? '')) throw error
    await writeFile(path, text, { flag: 'wx' })
  } finally {
    // A staged copy that cannot be removed is left to the orphaned-staging sweep.
    await unlink(staged).catch(() => undefined)
  }
}

/**
 * Write the mark naming `identity` into `directory`, created exclusively, and
 * answer the mark the folder holds afterwards: `identity`, or the one another
 * process wrote first.
 */
export const writeLocalMark = async (directory: string, identity: string): Promise<LocalMark> => {
  await mkdir(directory, { recursive: true })
  try {
    await createMarkWhole(directory, storeMarkPath(directory), markText(identity))
    return { kind: 'mark', identity: recordedStoreIdentity(identity) }
  } catch (error) {
    if (codeOf(error) !== 'EEXIST') throw error
    return readLocalMark(directory)
  }
}

/** How many of a mark's sampled keys a folder holds. */
export interface MarkPresence {
  readonly store: StoreIdentity
  readonly present: number
}

/** What a folder with no mark is, given the files it holds. */
export type FolderStoreDecision =
  | { readonly kind: 'new' }
  | { readonly kind: 'adopt'; readonly identity: StoreIdentity }
  | { readonly kind: 'conflict'; readonly stores: readonly MarkPresence[] }

/**
 * The local stores whose files `directory` holds, from recent keys of each
 * local store a catalog records (`keysByMark`), each with how many of its
 * sampled keys are there. A store none of whose keys is there is left out, and
 * a file no key names counts for no store.
 */
export const marksPresentIn = (
  directory: string,
  keysByMark: ReadonlyMap<string, readonly string[]>
): readonly MarkPresence[] =>
  [...keysByMark]
    .flatMap(([store, keys]) =>
      isStoreMark(store)
        ? [{ store, present: keys.filter((key) => existsSync(join(directory, key))).length }]
        : []
    )
    .filter((mark) => mark.present > 0)

/**
 * What a folder with no mark is, from recent keys of each local store a
 * catalog records (`keysByMark`): the store whose files it holds when they
 * are all one store's (its mark was lost in a copy), a new store when it holds
 * none, and a conflict, naming each store with how many of its files are
 * there, when it holds files of more than one.
 */
export const decideFolderStore = (
  directory: string,
  keysByMark: ReadonlyMap<string, readonly string[]>
): FolderStoreDecision => {
  const presence = marksPresentIn(directory, keysByMark)
  const [only] = presence
  if (only === undefined) return { kind: 'new' }
  return presence.length === 1
    ? { kind: 'adopt', identity: only.store }
    : { kind: 'conflict', stores: presence }
}

/** How many recent keys of each local store a folder with no mark is compared against. */
export const MARK_SAMPLE_SIZE = 100

/**
 * Group catalog rows (`store`, `key`), newest first, into the first
 * {@link MARK_SAMPLE_SIZE} keys of each local store's mark.
 */
export const sampleKeysByMark = (
  rows: readonly { readonly store: string | null; readonly key: string }[]
): ReadonlyMap<string, readonly string[]> => {
  const byMark = new Map<string, string[]>()
  for (const row of rows) {
    if (row.store === null || !isStoreMark(row.store)) continue
    const keys = byMark.get(row.store) ?? []
    if (keys.length < MARK_SAMPLE_SIZE) byMark.set(row.store, [...keys, row.key])
  }
  return byMark
}
