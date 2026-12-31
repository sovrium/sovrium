/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Writing a set of files of a config as one change: files created, files
 * changed, files taken away.
 *
 * Every text goes through a temporary file beside its place: all the temporary
 * files first, then the renames, in the order given. A file taken away is
 * renamed aside, and deleted once everything else has landed. A rename that
 * fails puts back every file already moved, takes away the ones created, and
 * names the file it could not write. A crash between two renames can still
 * leave the earlier files written; nothing here claims more than the
 * filesystem offers, and the config history holds what each of them was.
 *
 * What may be written is decided before this runs. `beforeEach` asks it again
 * of each file just before its rename, since a link can take a file's place in
 * between, and the place of a new file must still be empty then.
 */

import { chmod, lstat, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, relative } from 'node:path'
import { isConfinedRelativePath } from './config-history-versions'
import { createFoldersInside, isBindMountRefusal, replaceFile } from './history-restore-write'

/** One file of a change: its path, its bytes before (none for a new file) and after (none for one taken away). */
export interface FileWrite {
  readonly path: string
  readonly before: string | undefined
  readonly after: string | undefined
}

/** The filesystem calls a commit makes, injectable so a failed rename can be tested. */
export interface CommitFs {
  readonly writeFile: typeof writeFile
  readonly rename: typeof rename
  readonly rm: typeof rm
  readonly stat: typeof stat
  readonly chmod: typeof chmod
}

const NODE_FS: CommitFs = { writeFile, rename, rm, stat, chmod }

/** What a commit asks of its caller. */
export interface CommitOptions {
  readonly fs?: CommitFs
  /** Throws when a file may no longer be written; asked just before its rename. */
  readonly beforeEach?: (write: FileWrite) => Promise<void>
  /**
   * The project folder: the folders a new file needs are made inside it, and
   * one left empty by a file taken away goes with it.
   */
  readonly projectDir?: string
}

type StagedWrite = FileWrite & { readonly temp: string }

/**
 * A change in the order it lands: new files, changed files, the root, then the
 * files taken away, so a running app never reads a root naming a file that is
 * not there.
 */
export const inLandingOrder = <
  Write extends {
    readonly path: string
    readonly before: string | undefined
    readonly after: string | undefined
  },
>(
  writes: readonly Write[],
  root: string
): readonly Write[] => {
  const rank = ({ path, before, after }: Write): number => {
    if (after === undefined) return 3
    if (path === root) return 2
    return before === undefined ? 0 : 1
  }
  return writes.toSorted((a, b) => rank(a) - rank(b) || (a.path < b.path ? -1 : 1))
}

/** Named as the restore names its own, so a leftover of a crash is swept with them. */
const tempOf = (path: string, index: number): string =>
  `${path}.${String(process.pid)}.${String(Date.now())}${String(index)}.restore`

/** Remove the folders from `folder` up to the project that a change left empty. */
export const removeEmptyFolders = async (projectDir: string, folder: string): Promise<void> => {
  if (!isConfinedRelativePath(relative(projectDir, folder)) || folder === projectDir) return
  // A folder that still holds something refuses, and is kept with those above it.
  const removed = await rmdir(folder).then(
    () => true,
    () => false
  )
  if (removed) await removeEmptyFolders(projectDir, dirname(folder))
}

const tidy = async (
  writes: readonly FileWrite[],
  projectDir: string | undefined
): Promise<void> => {
  if (projectDir === undefined) return
  for (const { path } of writes) await removeEmptyFolders(projectDir, dirname(path))
}

const isNew = ({ before }: FileWrite): boolean => before === undefined
const isTakenAway = ({ after }: FileWrite): boolean => after === undefined

/** Drop the temporary files of `writes`, and the folders made for the new ones. */
const dropStaged = async (
  writes: readonly StagedWrite[],
  { fs = NODE_FS, projectDir }: CommitOptions
): Promise<void> => {
  const written = writes.filter((write) => !isTakenAway(write))
  await Promise.all(written.map(({ temp }) => fs.rm(temp, { force: true })))
  await tidy(written.filter(isNew), projectDir)
}

/** Write the temporary file of one write, with the permission bits of the file it replaces. */
const stageOne = async (
  { path, after, temp }: StagedWrite,
  { fs = NODE_FS, projectDir }: CommitOptions
): Promise<void> => {
  if (after === undefined) return
  if (projectDir !== undefined) await createFoldersInside(projectDir, dirname(path))
  const mode = await fs.stat(path).then(
    (found) => found.mode & 0o777,
    // No file there yet: the new one takes the default mode of a new file.
    () => undefined
  )
  const options = { encoding: 'utf-8', ...(mode === undefined ? {} : { mode }) } as const
  await fs.writeFile(temp, after, options)
  if (mode !== undefined) await fs.chmod(temp, mode)
}

const stage = async (
  writes: readonly FileWrite[],
  options: CommitOptions
): Promise<readonly StagedWrite[]> => {
  const staged = writes.map((write, index) => ({ ...write, temp: tempOf(write.path, index) }))
  for (const [index, write] of staged.entries()) {
    try {
      await stageOne(write, options)
    } catch (error) {
      await dropStaged(staged.slice(0, index + 1), options)
      throw error
    }
  }
  return staged
}

const requireEmptyPlace = async (path: string): Promise<void> => {
  const found = await lstat(path).catch(() => undefined)
  if (found !== undefined) throw new Error(`${path} is there now`)
}

/** Move one file into place, or aside; one mounted on its own cannot be, and is written where it is. */
const place = async (write: StagedWrite, { fs = NODE_FS, beforeEach }: CommitOptions) => {
  const { path, after, temp } = write
  await beforeEach?.(write)
  if (after === undefined) return fs.rename(path, temp)
  if (isNew(write)) await requireEmptyPlace(path)
  return fs.rename(temp, path).catch(async (error: unknown) => {
    if (!isBindMountRefusal(error)) throw error
    await beforeEach?.(write)
    await fs.writeFile(path, after)
    await fs.rm(temp, { force: true })
  })
}

const putBack = async ({ path, before, after, temp }: StagedWrite): Promise<void> => {
  if (before === undefined) return rm(path, { force: true })
  if (after === undefined) return rename(temp, path)
  return replaceFile(path, new TextEncoder().encode(before))
}

/** A file that could not be written, once the ones before it were put back. */
export class CommitFailed extends Error {
  override readonly name = 'CommitFailed'
  constructor(
    readonly path: string,
    cause: unknown
  ) {
    super(`Could not write ${path}; the files already written were put back.`, { cause })
  }
}

/**
 * Write every file as one change, or none. A failed rename restores the files
 * already moved, the last first, then throws {@link CommitFailed} naming the file.
 *
 * @param writes - the files to write, in the order they are to land.
 * @param options - the last check of each file, the project, and the filesystem, for tests.
 */
export const commitWrites = async (
  writes: readonly FileWrite[],
  options: CommitOptions = {}
): Promise<void> => {
  const { fs = NODE_FS, projectDir } = options
  const staged = await stage(writes, options)
  for (const [index, write] of staged.entries()) {
    try {
      await place(write, options)
    } catch (error) {
      for (const placed of staged.slice(0, index).toReversed()) await putBack(placed)
      await dropStaged(staged.slice(index), options)
      await tidy(staged.slice(0, index).filter(isNew), projectDir)
      throw new CommitFailed(write.path, error)
    }
  }
  const gone = staged.filter(isTakenAway)
  // Out of its place already: one that cannot be deleted is swept with the restore's own leftovers.
  await Promise.all(gone.map(({ temp }) => fs.rm(temp, { force: true }).catch(() => undefined)))
  await tidy(gone, projectDir)
}
