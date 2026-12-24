/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lstat, mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { Effect } from 'effect'
import { ComputerFailure } from '@/application/ports/services/computer-host'
import {
  computerFailureMessage,
  type ComputerFailureCode,
} from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import {
  computerPathRefusal,
  computerPathSegments,
} from '@/domain/models/app/automations/actions/computer/computer-path-service'
import { machineRootRefusal } from './computer-machine-grant-refusal'
import type { Stats } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'

/**
 * Where a place of a person's folder is on this machine, confined to its
 * folder at each use ([internal ref] D5, steps 1 to 3).
 *
 *   1. the path is plain and relative (`computerPathRefusal`), checked on the
 *      rendered value before the disk is touched: `path_refused`;
 *   2. the folder's bound place is resolved through its links at EACH use,
 *      so a folder unplugged since is `folder_unavailable` and nothing is
 *      created in its place, and one replaced by a link to a place its
 *      binding could not name (the disk, the home folder, the app's own data)
 *      is `path_refused`;
 *   3. every subfolder on the way is walked one at a time: a link on the way
 *      is resolved, and refused (`path_refused`) when it leads outside the
 *      folder, compared segment by segment. A write creates the subfolders it
 *      lacks, and only after every check of the step passed.
 *
 * Every message names the folder and the path inside it, never where they
 * are on the machine. A refusal of the system (`EACCES`, `EPERM`) is
 * `computer_permission_denied`, saying where access is given.
 */

/** One folder's bound place on the machine, as the binding names it. */
export type FolderBinding = (name: string) => string | undefined

/** A place of a person's folder, checked: its folder, its root, its parent and its name. */
export interface CheckedPlace {
  readonly folder: string
  /** As the step wrote it, relative to the folder. */
  readonly path: string
  /** The folder's root, resolved through its links. */
  readonly root: string
  /** The segments of the path, the file's name last. */
  readonly segments: readonly string[]
}

export const placeFailure = (code: ComputerFailureCode, detail: string): ComputerFailure =>
  new ComputerFailure({ code, message: computerFailureMessage(code, detail) })

/** What an error of the file system says, by its code. */
export const fsCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { readonly code: unknown }).code)
    : undefined

/** The system refused the engine access to `folder`. */
export const permissionDenied = (folder: string): ComputerFailure =>
  placeFailure(
    'computer_permission_denied',
    `the computer refused this app access to the folder "${folder}": allow it in the system settings (Privacy & Security, Files and Folders) or in the folder's permissions.`
  )

/** `folder` is not there now: unplugged, renamed or deleted. */
const unavailable = (folder: string): ComputerFailure =>
  placeFailure(
    'folder_unavailable',
    `the folder "${folder}" is not there now: plug in its drive, or bind it again where it is.`
  )

/** The path leaves `folder`, or could not be read as a place inside it. */
export const pathRefused = (folder: string, path: string, why: string): ComputerFailure =>
  placeFailure('path_refused', `the path "${path}" in the folder "${folder}" is refused: ${why}.`)

/** Nothing is at the path. */
export const notFound = (folder: string, path: string): ComputerFailure =>
  placeFailure('file_not_found', `there is no file "${path}" in the folder "${folder}".`)

/** Whether `child` is `parent` or inside it, segment by segment. */
export const isWithin = (child: string, parent: string): boolean => {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** A promise of the file system, its rejection the failure `onError` names. */
export const attemptFs = <A>(
  run: () => Promise<A>,
  onError: (error: unknown) => ComputerFailure
): Effect.Effect<A, ComputerFailure> => Effect.tryPromise({ try: run, catch: onError })

/** The failure an unexpected file-system error is: the system's refusal, or the folder gone. */
export const fsFailure =
  (folder: string, path: string) =>
  (error: unknown): ComputerFailure => {
    const code = fsCode(error)
    if (code === 'EACCES' || code === 'EPERM') return permissionDenied(folder)
    if (code === 'ENOENT' || code === 'ENOTDIR') return notFound(folder, path)
    if (code === 'ELOOP') return pathRefused(folder, path, 'it goes through a link')
    return placeFailure(
      'computer_unavailable',
      `the computer could not reach "${path}" in the folder "${folder}" (${code ?? 'unknown error'}).`
    )
  }

/** The bound place of `folder`, resolved through its links, now. */
const rootOf = (binding: FolderBinding, folder: string): Effect.Effect<string, ComputerFailure> =>
  Effect.gen(function* () {
    const bound = binding(folder)
    if (bound === undefined) {
      return yield* placeFailure(
        'folder_not_bound',
        `no folder is bound to the name "${folder}": grant it in the desktop app under Folders, or bind it on a server with its environment variable.`
      )
    }
    const root = yield* attemptFs(
      () => realpath(bound),
      (error) => {
        const code = fsCode(error)
        return code === 'EACCES' || code === 'EPERM'
          ? permissionDenied(folder)
          : unavailable(folder)
      }
    )
    const stats = yield* attemptFs(() => lstat(root), fsFailure(folder, ''))
    if (!stats.isDirectory()) return yield* unavailable(folder)
    const refusal = machineRootRefusal(root)
    if (refusal !== undefined) {
      return yield* placeFailure(
        'path_refused',
        `the folder "${folder}" now leads to a place this app may not reach (${refusal}): grant or bind it again where it is.`
      )
    }
    return root
  })

/** Check `path` and resolve the root of `folder`: steps 1 and 2. */
export const checkPlace = (
  binding: FolderBinding,
  place: { readonly folder: string; readonly path: string }
): Effect.Effect<CheckedPlace, ComputerFailure> =>
  Effect.gen(function* () {
    const refusal = computerPathRefusal(place.path)
    if (refusal !== undefined) return yield* pathRefused(place.folder, place.path, refusal)
    const root = yield* rootOf(binding, place.folder)
    return { ...place, root, segments: computerPathSegments(place.path) }
  })

/** The root of `folder` alone, for listing it. */
export const checkFolder = rootOf

/** What lies at `at`, or `undefined` when nothing does. */
export const lstatOrNothing = (
  at: string,
  onError: (error: unknown) => ComputerFailure
): Effect.Effect<Stats | undefined, ComputerFailure> =>
  attemptFs(
    () =>
      lstat(at).catch((error: unknown) => {
        const code = fsCode(error)
        if (code === 'ENOENT') return undefined
        throw error
      }),
    onError
  )

/** How much one read of a file takes at a time. */
const READ_CHUNK_BYTES = 1024 * 1024

/**
 * The bytes of an open file, stopping once `limit` are read: a file that grows
 * while it is read is never taken whole into memory.
 */
export const readAtMost = async (
  handle: FileHandle,
  limit: number,
  read: { readonly chunks: readonly Uint8Array[]; readonly size: number } = { chunks: [], size: 0 }
): Promise<Uint8Array> => {
  if (read.size >= limit) return new Uint8Array(Buffer.concat(read.chunks))
  const chunk = new Uint8Array(Math.min(READ_CHUNK_BYTES, limit - read.size))
  const { bytesRead } = await handle.read(chunk, 0, chunk.byteLength, null)
  if (bytesRead === 0) return new Uint8Array(Buffer.concat(read.chunks))
  return readAtMost(handle, limit, {
    chunks: [...read.chunks, chunk.subarray(0, bytesRead)],
    size: read.size + bytesRead,
  })
}

/** One subfolder on the way: `undefined` when missing, its place otherwise. */
const stepInto = (
  place: CheckedPlace,
  at: string
): Effect.Effect<string | undefined, ComputerFailure> =>
  Effect.gen(function* () {
    const fail = fsFailure(place.folder, place.path)
    const stats = yield* lstatOrNothing(at, fail)
    if (stats === undefined) return undefined
    if (stats.isDirectory()) return at
    if (!stats.isSymbolicLink()) {
      return yield* pathRefused(place.folder, place.path, 'a file stands where a subfolder should')
    }
    const target = yield* attemptFs(() => realpath(at), fail)
    if (!isWithin(target, place.root)) {
      return yield* pathRefused(
        place.folder,
        place.path,
        'a link on the way leads outside the folder'
      )
    }
    const targetStats = yield* attemptFs(() => lstat(target), fail)
    if (!targetStats.isDirectory()) {
      return yield* pathRefused(place.folder, place.path, 'a file stands where a subfolder should')
    }
    return target
  })

/**
 * The subfolder holding the file of `place`, walked from the root (step 3):
 * `undefined` when one is missing and `create` is off; created, with no
 * execute bit removed from a folder (a folder needs it to be entered), when
 * `create` is on.
 */
export const parentOf = (
  place: CheckedPlace,
  create: boolean
): Effect.Effect<string | undefined, ComputerFailure> => {
  const subfolders = place.segments.slice(0, -1)
  const walk = (
    at: string,
    rest: readonly string[]
  ): Effect.Effect<string | undefined, ComputerFailure> =>
    Effect.gen(function* () {
      const [next, ...after] = rest
      if (next === undefined) return at
      const candidate = join(at, next)
      const found = yield* stepInto(place, candidate)
      if (found !== undefined) return yield* walk(found, after)
      if (!create) return undefined
      yield* attemptFs(
        () =>
          mkdir(candidate).catch((error: unknown) => {
            if (fsCode(error) !== 'EEXIST') throw error
          }),
        fsFailure(place.folder, place.path)
      )
      const made = yield* stepInto(place, candidate)
      return made === undefined ? undefined : yield* walk(made, after)
    })
  return walk(place.root, subfolders)
}

/** The file's own name in its subfolder. */
export const leafOf = (place: CheckedPlace): string => place.segments.at(-1) ?? ''
