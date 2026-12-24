/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lstat, opendir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { Effect } from 'effect'
import {
  FOLDER_LOOK_MAX_FILES,
  isFolderTriggerName,
  type FolderFileVersion,
} from '@/domain/models/app/automations/trigger/folder-trigger-service'
import { fsCode } from './computer-folder-place'
import { machineRootRefusal } from './computer-machine-grant-refusal'

/**
 * One look at a person's folder for its `folder` triggers ([internal ref] D7): the
 * regular files directly in it, each with its version, never following a
 * link and never entering a subfolder.
 *
 * The folder's place is resolved through its links at each look, so a drive
 * unplugged since is `unavailable` and one plugged back in is read again. At
 * most {@link FOLDER_LOOK_MAX_FILES} names are read per look, in the order
 * the system lists them, then sorted: a look over that bound says so
 * (`complete: false`), and nothing it did not see is forgotten.
 */

/** What one look found. */
export type FolderLook =
  | {
      readonly kind: 'seen'
      /** The folder's place, resolved through its links. */
      readonly place: string
      readonly files: readonly FolderFileVersion[]
      /** Every name of the folder was read. */
      readonly complete: boolean
    }
  | { readonly kind: 'unbound' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'denied' }

/** An error of the file system, read as what it says of the folder. */
const failedLook = (error: unknown): FolderLook => {
  const code = fsCode(error)
  return code === 'EACCES' || code === 'EPERM' ? { kind: 'denied' } : { kind: 'unavailable' }
}

/** The trigger-file names of `directory`, in its order, stopping after `limit`. */
async function* triggerNames(
  directory: AsyncIterable<{ readonly name: string; isFile: () => boolean }>,
  limit: number
): AsyncGenerator<string> {
  let taken = 0
  for await (const entry of directory) {
    if (taken >= limit) return
    // A directory, a link, a device: never a trigger file, never followed.
    if (entry.isFile() && isFolderTriggerName(entry.name)) {
      taken += 1
      yield entry.name
    }
  }
}

/** The names directly in `place`, at most {@link FOLDER_LOOK_MAX_FILES} of them. */
const namesIn = async (
  place: string
): Promise<{ readonly names: readonly string[]; readonly complete: boolean }> => {
  const directory = await opendir(place)
  try {
    // One past the cap says whether the folder holds more than a look reads.
    const names = await Array.fromAsync(triggerNames(directory, FOLDER_LOOK_MAX_FILES + 1))
    return names.length > FOLDER_LOOK_MAX_FILES
      ? { names: names.slice(0, FOLDER_LOOK_MAX_FILES), complete: false }
      : { names, complete: true }
  } finally {
    await directory.close().catch(() => undefined)
  }
}

/** The version of the regular file `name` in `place`, or `undefined` when it is gone or no longer one. */
const versionOf = async (place: string, name: string): Promise<FolderFileVersion | undefined> => {
  const stats = await lstat(join(place, name)).catch(() => undefined)
  if (stats === undefined || !stats.isFile()) return undefined
  return {
    path: name,
    size: stats.size,
    modifiedAtMs: stats.mtimeMs,
    identity: `${String(stats.dev)}:${String(stats.ino)}`,
  }
}

/** The version of each of `names`, one file at a time: a look never holds more than one descriptor open. */
async function* versionsOf(
  place: string,
  names: readonly string[]
): AsyncGenerator<FolderFileVersion | undefined> {
  for (const name of names) yield await versionOf(place, name)
}

/** Read the folder bound at `bound` (or none): its files, or why they could not be read. */
const readFolder = async (bound: string): Promise<FolderLook> => {
  const place = await realpath(bound)
  const stats = await lstat(place)
  // A folder replaced by a link to a place its binding could not name is not read.
  if (!stats.isDirectory() || machineRootRefusal(place) !== undefined)
    return { kind: 'unavailable' }
  const { names, complete } = await namesIn(place)
  const versions = await Array.fromAsync(versionsOf(place, names))
  const files = versions
    .filter((version): version is FolderFileVersion => version !== undefined)
    .toSorted((a, b) => a.path.localeCompare(b.path))
  return { kind: 'seen', place, files, complete }
}

/** Look at the folder bound at `bound` now. Never fails: an unreadable folder says why. */
export const lookAtFolder = (bound: string | undefined): Effect.Effect<FolderLook> =>
  bound === undefined
    ? Effect.succeed({ kind: 'unbound' })
    : Effect.tryPromise({ try: () => readFolder(bound), catch: failedLook }).pipe(
        Effect.catch((look) => Effect.succeed(look)),
        Effect.withSpan('computer.folder.look')
      )
