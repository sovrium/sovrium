/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether one folder is another, or holds it, by what they are on the disk.
 *
 * Two paths name one folder when the disk gives them the same device and inode,
 * so a link, a mount or another spelling changes nothing. The text of a path is
 * never compared, with two exceptions the disk itself leaves no other answer to:
 *
 * - **A folder that does not exist yet** is its nearest existing parent and the
 *   names still to create under it. Those names compare as that parent's volume
 *   compares them: without letter case where it ignores it.
 * - **A file system that gives no inode** (`0`, which some Windows volumes and
 *   network shares answer) is compared by the folder's real path, links
 *   followed, letter case left out.
 */

import { lstat, readlink, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { foldCase, ignoresLetterCase } from '@/infrastructure/filesystem/name-comparison'

/** What is asked of the disk; a test answers in its place. */
export interface FolderDisk {
  /** The device and inode at a path, links followed; `undefined` when nothing is there. */
  readonly stat: (
    path: string
  ) => Promise<{ readonly dev: bigint; readonly ino: bigint } | undefined>
  /** The real path of something that is there. */
  readonly realPath: (path: string) => Promise<string>
  /** Where a link whose target does not exist yet points; `undefined` for anything else. */
  readonly leadsTo: (path: string) => Promise<string | undefined>
  /** Whether names in a folder that exists are compared without their letter case. */
  readonly ignoresLetterCase: (folder: string) => Promise<boolean>
}

/** Nothing there, or a file where the path needs a folder. */
const isAbsent = (cause: unknown): boolean => {
  const code = (cause as { readonly code?: string } | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** The disk this process runs on. */
export const realDisk: FolderDisk = {
  stat: (path) =>
    // As big integers: a 64-bit Windows file id does not fit a number.
    stat(path, { bigint: true }).then(
      ({ dev, ino }) => ({ dev, ino }),
      (cause: unknown) => {
        if (isAbsent(cause)) return undefined
        throw cause
      }
    ),
  realPath: (path) => realpath(path),
  leadsTo: async (path) => {
    const info = await lstat(path).catch(() => undefined)
    if (info?.isSymbolicLink() !== true) return undefined
    // From the folder the link really sits in, as the system reads it.
    return resolve(await realpath(dirname(path)), await readlink(path))
  },
  ignoresLetterCase,
}

/** A folder: the nearest one that exists, and the names still to create below it. */
interface Located {
  readonly existing: string
  readonly identity: string
  readonly toCreate: readonly string[]
}

const locate = async (
  path: string,
  disk: FolderDisk,
  toCreate: readonly string[] = []
): Promise<Located> => {
  const found = await disk.stat(path)
  const parent = dirname(path)
  if (found === undefined && parent !== path) {
    return locate(parent, disk, [basename(path), ...toCreate])
  }
  const identity =
    found === undefined || found.ino === 0n
      ? `path ${foldCase(found === undefined ? path : await disk.realPath(path))}`
      : `inode ${String(found.dev)} ${String(found.ino)}`
  return { existing: path, identity, toCreate }
}

const isSameFolder = async (one: Located, other: Located, disk: FolderDisk): Promise<boolean> => {
  if (one.identity !== other.identity || one.toCreate.length !== other.toCreate.length) return false
  if (one.toCreate.every((name, index) => name === other.toCreate[index])) return true
  if (!(await disk.ignoresLetterCase(one.existing))) return false
  return one.toCreate.every(
    (name, index) => foldCase(name) === foldCase(other.toCreate[index] ?? '')
  )
}

/** The path from `folder` down to `path`, looking at `path` and then at each folder above it. */
const climb = async (
  folder: Located,
  path: string,
  disk: FolderDisk,
  below: readonly string[] = []
): Promise<string | undefined> => {
  if (await isSameFolder(folder, await locate(path, disk), disk)) return below.join('/')
  const parent = dirname(path)
  return parent === path ? undefined : climb(folder, parent, disk, [basename(path), ...below])
}

/** How many links that lead nowhere yet are followed, one after the other. */
const MAX_LINK_HOPS = 40

/** The path `inner` leads to, every link on it followed, one to create included. */
const followed = async (inner: string, disk: FolderDisk, hops = 0): Promise<string> => {
  const { existing, toCreate } = await locate(inner, disk)
  const [next, ...rest] = toCreate
  const target =
    next === undefined || hops === MAX_LINK_HOPS
      ? undefined
      : await disk.leadsTo(join(existing, next))
  if (target !== undefined) return followed(join(target, ...rest), disk, hops + 1)
  const real = dirname(existing) === existing ? existing : await disk.realPath(existing)
  return join(real, ...toCreate)
}

/**
 * Every place `inner` has inside `folder`, `/`-separated: the one its path is
 * written with, and the one it leads to when a link is on the way. `''` when
 * they are the same folder; empty when `folder` does not hold it. Both paths
 * are absolute.
 */
export const placesWithin = async (
  folder: string,
  inner: string,
  disk: FolderDisk = realDisk
): Promise<readonly string[]> => {
  const target = await locate(folder, disk)
  const written = await climb(target, inner, disk)
  const real = await climb(target, await followed(inner, disk), disk)
  return [...new Set([written, real].filter((place) => place !== undefined))]
}

/** The first of {@link placesWithin}, `undefined` when `folder` does not hold `inner`. */
export const placeWithin = async (
  folder: string,
  inner: string,
  disk: FolderDisk = realDisk
): Promise<string | undefined> => (await placesWithin(folder, inner, disk))[0]
