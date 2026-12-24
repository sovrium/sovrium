/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, copyFile, link, lstat, open, readdir, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Effect } from 'effect'
import {
  attemptFs,
  checkFolder,
  checkPlace,
  fsCode,
  fsFailure,
  leafOf,
  lstatOrNothing,
  notFound,
  parentOf,
  pathRefused,
  placeFailure,
  readAtMost,
  type CheckedPlace,
  type FolderBinding,
} from './computer-folder-place'
import { searchFolder } from './computer-folder-search'
import type {
  ComputerFailure,
  ComputerFileRead,
  ComputerFileWritten,
  ComputerHost,
  ComputerListEntry,
  ComputerPlace,
  ComputerWriteOptions,
} from '@/application/ports/services/computer-host'
import type { Stats } from 'node:fs'

/**
 * The engine's own work on a person's folders ([internal ref] D3, D5 steps 4 to 7),
 * every place confined by `computer-folder-place.ts` first.
 *
 *   - a file is opened `O_NOFOLLOW` and its device and inode compared with
 *     what was checked, so a file swapped for a link between the check and
 *     the use is refused;
 *   - only regular files are read, written over, copied or moved: a link, a
 *     folder, a pipe or a socket is `file_type_refused`, and so is a file read
 *     or copied that has another name on the disk (a hard link);
 *   - a file is written whole into a temporary file beside its target, created
 *     `O_CREAT | O_EXCL | O_NOFOLLOW`, then put in place: linked when nothing
 *     may be replaced (an existing file is `file_exists`, never overwritten by
 *     a race), renamed when `replace` is on;
 *   - every file the family produces is readable and writable, never
 *     executable: at most `0644`, the umask applied (a file the umask keeps
 *     private stays private), a moved or copied file losing its execute bits;
 *   - a read never takes more than the cap into memory, even from a file that
 *     grows while it is read;
 *   - a listing gives one level, a window of {@link LIST_WINDOW} entries in
 *     name order with the true total.
 */

/** The most entries a listing gives ([internal ref] D5, limits). */
export const LIST_WINDOW = 500

/** The most a file the family produces may allow: read and write, never execute. */
const FILE_MODE = 0o644

/** The prefix of the temporary file a write fills before putting it in place. */
const TEMP_PREFIX = '.sovrium-'

const typeRefused = (place: ComputerPlace, why: string): ComputerFailure =>
  placeFailure(
    'file_type_refused',
    `"${place.path}" in the folder "${place.folder}" ${why}: only plain files are read, written, copied or moved.`
  )

const tooLarge = (place: ComputerPlace, maxBytes: number): ComputerFailure =>
  placeFailure(
    'file_too_large',
    `"${place.path}" in the folder "${place.folder}" is over the limit of ${String(maxBytes)} bytes a file may hold (SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES).`
  )

const exists = (place: ComputerPlace): ComputerFailure =>
  placeFailure(
    'file_exists',
    `a file is already at "${place.path}" in the folder "${place.folder}": it was kept; set replace: true to replace it.`
  )

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** A file with a second name on the disk, which may lie outside every granted folder: never read. */
const HARD_LINKED = 'has another name on the disk (a hard link)'

/** Why what lies at a place is not a plain file, or `undefined` when it is one. */
const notPlainFile = (stats: Stats): string | undefined => {
  if (stats.isSymbolicLink()) return 'is a link'
  if (stats.isDirectory()) return 'is a folder'
  return stats.isFile() ? undefined : 'is not a plain file'
}

/** The plain file at a checked place, its place and its stats; `file_not_found` when absent. */
const existingFile = (
  place: CheckedPlace
): Effect.Effect<{ readonly at: string; readonly stats: Stats }, ComputerFailure> =>
  Effect.gen(function* () {
    const parent = yield* parentOf(place, false)
    if (parent === undefined) return yield* notFound(place.folder, place.path)
    const at = join(parent, leafOf(place))
    const stats = yield* lstatOrNothing(at, fsFailure(place.folder, place.path))
    if (stats === undefined) return yield* notFound(place.folder, place.path)
    const refusal = notPlainFile(stats)
    if (refusal !== undefined) return yield* typeRefused(place, refusal)
    return { at, stats }
  })

/** Fail when a file is at the target and may not be replaced, or is not a plain file. */
const checkTarget = (place: CheckedPlace, replace: boolean): Effect.Effect<void, ComputerFailure> =>
  Effect.gen(function* () {
    const parent = yield* parentOf(place, false)
    if (parent === undefined) return
    const stats = yield* lstatOrNothing(
      join(parent, leafOf(place)),
      fsFailure(place.folder, place.path)
    )
    if (stats === undefined) return
    const refusal = notPlainFile(stats)
    if (refusal !== undefined) return yield* typeRefused(place, refusal)
    if (!replace) return yield* exists(place)
  })

/** Read the plain file at `place`, at most `maxBytes`, opened without following a link. */
const readPlace = (
  place: CheckedPlace,
  maxBytes: number
): Effect.Effect<ComputerFileRead, ComputerFailure> =>
  Effect.gen(function* () {
    const { at, stats } = yield* existingFile(place)
    if (stats.nlink > 1) return yield* typeRefused(place, HARD_LINKED)
    if (stats.size > maxBytes) return yield* tooLarge(place, maxBytes)
    const fail = fsFailure(place.folder, place.path)
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    return yield* Effect.acquireUseRelease(
      attemptFs(() => open(at, flags), fail),
      (handle) =>
        Effect.gen(function* () {
          const opened = yield* attemptFs(() => handle.stat(), fail)
          if (!opened.isFile() || opened.dev !== stats.dev || opened.ino !== stats.ino) {
            return yield* pathRefused(
              place.folder,
              place.path,
              'the file changed while it was read'
            )
          }
          if (opened.nlink > 1) return yield* typeRefused(place, HARD_LINKED)
          if (opened.size > maxBytes) return yield* tooLarge(place, maxBytes)
          const bytes = yield* attemptFs(() => readAtMost(handle, maxBytes + 1), fail)
          if (bytes.byteLength > maxBytes) return yield* tooLarge(place, maxBytes)
          return {
            bytes,
            size: bytes.byteLength,
            modifiedAt: opened.mtime.toISOString(),
            sha256: sha256Of(bytes),
          }
        }),
      // effect-promise: total -- closing a handle this read opened; a failed close loses nothing.
      (handle) => Effect.promise(() => handle.close().catch(() => undefined))
    )
  })

/** Remove a temporary file, whatever is left of it. */
const removeTemp = (at: string): Effect.Effect<void> =>
  // effect-promise: total -- the temporary file may already be in place or gone.
  Effect.promise(() => unlink(at).catch(() => undefined))

/** What a file system without hard links answers `link`. */
const NO_HARD_LINKS: ReadonlySet<string> = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])

/** Put the filled temporary file `temp` at `at`: linked when nothing may be replaced, renamed otherwise. */
const putInPlace = (
  place: CheckedPlace,
  temp: string,
  at: string,
  replace: boolean
): Effect.Effect<void, ComputerFailure> => {
  const fail = fsFailure(place.folder, place.path)
  if (replace) {
    return Effect.gen(function* () {
      const stats = yield* lstatOrNothing(at, fail)
      const refusal = stats === undefined ? undefined : notPlainFile(stats)
      if (refusal !== undefined) return yield* typeRefused(place, refusal)
      yield* attemptFs(() => rename(temp, at), fail)
    })
  }
  return attemptFs(
    () =>
      link(temp, at).then(
        () => 'linked' as const,
        (error: unknown) => {
          const code = fsCode(error)
          if (code === 'EEXIST') return 'exists' as const
          if (!NO_HARD_LINKS.has(code ?? '')) throw error
          // A file system without hard links: renamed into place only while the target is absent.
          return lstat(at).then(
            () => 'exists' as const,
            (absent: unknown) => {
              if (fsCode(absent) !== 'ENOENT') throw absent
              return rename(temp, at).then(() => 'linked' as const)
            }
          )
        }
      ),
    fail
  ).pipe(
    Effect.flatMap((outcome) => (outcome === 'exists' ? Effect.fail(exists(place)) : Effect.void))
  )
}

/** Fill a temporary file beside the target with `fill`, then put it in place. */
const throughTemp = (
  place: CheckedPlace,
  replace: boolean,
  fill: (temp: string) => Promise<unknown>
): Effect.Effect<void, ComputerFailure> =>
  Effect.gen(function* () {
    yield* checkTarget(place, replace)
    const parent = yield* parentOf(place, true)
    if (parent === undefined) return yield* notFound(place.folder, place.path)
    const temp = join(parent, `${TEMP_PREFIX}${randomUUID()}.tmp`)
    const fail = fsFailure(place.folder, place.path)
    yield* attemptFs(async () => {
      await fill(temp)
      // Execute bits cleared, nothing widened: a write keeps the umask, a copy its source's mode.
      await chmod(temp, (await lstat(temp)).mode & FILE_MODE)
    }, fail).pipe(
      Effect.flatMap(() => putInPlace(place, temp, join(parent, leafOf(place)), replace)),
      Effect.ensuring(removeTemp(temp))
    )
  })

/** Write `bytes` at `place`, whole or not at all. */
const writePlace = (
  place: CheckedPlace,
  bytes: Uint8Array,
  options: ComputerWriteOptions
): Effect.Effect<ComputerFileWritten, ComputerFailure> =>
  Effect.gen(function* () {
    if (bytes.byteLength > options.maxBytes) return yield* tooLarge(place, options.maxBytes)
    const flags = constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW
    yield* throughTemp(place, options.replace, async (temp) => {
      const handle = await open(temp, flags, FILE_MODE)
      try {
        await handle.writeFile(bytes)
      } finally {
        await handle.close()
      }
    })
    return { size: bytes.byteLength, sha256: sha256Of(bytes) }
  })

/** Whether the two places are the same file name in the same folder. */
const samePlace = (from: CheckedPlace, to: CheckedPlace): boolean =>
  from.root === to.root && from.path === to.path

/** Move the plain file at `from` to `to`, never executable once there. */
const movePlace = (
  from: CheckedPlace,
  to: CheckedPlace,
  replace: boolean
): Effect.Effect<void, ComputerFailure> =>
  Effect.gen(function* () {
    const source = yield* existingFile(from)
    if (samePlace(from, to)) return
    yield* checkTarget(to, replace)
    const parent = yield* parentOf(to, true)
    if (parent === undefined) return yield* notFound(to.folder, to.path)
    const at = join(parent, leafOf(to))
    const fail = fsFailure(to.folder, to.path)
    const moved = yield* attemptFs(
      () =>
        (replace ? rename(source.at, at) : link(source.at, at).then(() => unlink(source.at))).then(
          () => 'moved' as const,
          (error: unknown) => {
            const code = fsCode(error)
            if (code === 'EEXIST') return 'exists' as const
            if (code === 'EXDEV' || code === 'EPERM' || code === 'ENOTSUP') return 'copy' as const
            throw error
          }
        ),
      fail
    )
    if (moved === 'exists') return yield* exists(to)
    if (moved === 'copy') {
      // Another disk, or a file system without hard links: copied whole, then the source removed.
      yield* throughTemp(to, replace, (temp) => copyFile(source.at, temp, constants.COPYFILE_EXCL))
      yield* attemptFs(() => unlink(source.at), fsFailure(from.folder, from.path))
      return
    }
    yield* attemptFs(() => chmod(at, source.stats.mode & FILE_MODE), fail)
  })

/** What a listed entry is, never followed. */
const kindOf = (stats: Stats): ComputerListEntry['kind'] => {
  if (stats.isSymbolicLink()) return 'link'
  if (stats.isDirectory()) return 'folder'
  return stats.isFile() ? 'file' : 'other'
}

/** One level of a folder (or a subfolder of it), a window of it in name order. */
const listPlace = (
  binding: FolderBinding,
  place: { readonly folder: string; readonly path?: string | undefined }
) =>
  Effect.gen(function* () {
    const path = place.path ?? ''
    const dir =
      path === ''
        ? yield* checkFolder(binding, place.folder)
        : yield* Effect.gen(function* () {
            const checked = yield* checkPlace(binding, { folder: place.folder, path })
            const found = yield* parentOf(
              { ...checked, segments: [...checked.segments, ''] },
              false
            )
            return found ?? (yield* notFound(place.folder, path))
          })
    const fail = fsFailure(place.folder, path)
    const names = (yield* attemptFs(() => readdir(dir), fail)).toSorted((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    )
    const entries = yield* Effect.forEach(
      names.slice(0, LIST_WINDOW),
      (name) =>
        lstatOrNothing(join(dir, name), fail).pipe(
          Effect.map((stats): readonly ComputerListEntry[] =>
            stats === undefined
              ? []
              : [
                  {
                    name,
                    path: path === '' ? name : `${path}/${name}`,
                    kind: kindOf(stats),
                    size: stats.size,
                    modifiedAt: stats.mtime.toISOString(),
                  },
                ]
          )
        ),
      { concurrency: 16 }
    )
    return { entries: entries.flat(), total: names.length, more: names.length > LIST_WINDOW }
  })

/**
 * Whether the file at `place` may be handed to the desktop app to open: a
 * plain file, inside its folder, with no execute bit ([internal ref] D6).
 */
export const checkOpenable = (
  binding: FolderBinding,
  place: ComputerPlace
): Effect.Effect<void, ComputerFailure> =>
  Effect.gen(function* () {
    const checked = yield* checkPlace(binding, place)
    const { stats } = yield* existingFile(checked)
    if ((stats.mode & 0o111) !== 0) {
      return yield* placeFailure(
        'file_type_refused',
        `"${place.path}" in the folder "${place.folder}" can be run as a program, so it is not opened.`
      )
    }
  })

/** The engine's file operations over the folders `binding` names. */
export const makeFolderFiles = (binding: FolderBinding): ComputerHost['Service']['files'] => ({
  list: (place) => listPlace(binding, place),
  read: (place, maxBytes) =>
    checkPlace(binding, place).pipe(Effect.flatMap((checked) => readPlace(checked, maxBytes))),
  write: (place, bytes, options) =>
    checkPlace(binding, place).pipe(
      Effect.flatMap((checked) => writePlace(checked, bytes, options))
    ),
  copy: (from, to, options) =>
    Effect.gen(function* () {
      const source = yield* checkPlace(binding, from)
      const target = yield* checkPlace(binding, to)
      yield* checkTarget(target, options.replace)
      const read = yield* readPlace(source, options.maxBytes)
      return yield* writePlace(target, read.bytes, options)
    }),
  move: (from, to, options) =>
    Effect.gen(function* () {
      const source = yield* checkPlace(binding, from)
      const target = yield* checkPlace(binding, to)
      yield* movePlace(source, target, options.replace)
    }),
  search: (query) => searchFolder(binding, query),
})
