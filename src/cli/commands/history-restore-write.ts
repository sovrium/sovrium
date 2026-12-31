/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a config restore may write, and how it writes.
 *
 * Every destination is judged before anything is recorded or written: it is
 * absent, or a regular file with one link, and no component of its path below
 * the project directory is a symbolic link. Then the files are written one at
 * a time, in path order, each to a temporary file beside it renamed over the
 * original, with the path re-checked for links just before each rename. A
 * failure stops the restore and says exactly which files were written.
 */

import {
  chmod,
  lstat,
  mkdir,
  readdir,
  rename as renameFile,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { isProcessRunning } from '@/infrastructure/server/lock-file'
import { readRegularFile } from './config-history-copy'
import { isConfinedRelativePath } from './config-history-versions'

/** What a destination is, for a restore. */
export type DestinationVerdict =
  | { readonly kind: 'ok' }
  | { readonly kind: 'link'; readonly path: string }
  | { readonly kind: 'not-plain' }
  | { readonly kind: 'foreign' }

/** The first component of `file` below `projectDir` that is a symbolic link, if any. */
const linkOnTheWay = async (projectDir: string, file: string): Promise<string | undefined> => {
  const parts = file.split(sep)
  const prefixes = parts.map((_, index) => parts.slice(0, index + 1).join(sep))
  const verdicts = await Promise.all(
    prefixes.map(async (prefix) => {
      const info = await lstat(join(projectDir, prefix)).catch(() => undefined)
      return info?.isSymbolicLink() === true ? prefix : undefined
    })
  )
  return verdicts.find((verdict) => verdict !== undefined)
}

/**
 * Whether a restore may write `file` (relative to the project): absent, or a
 * regular file with exactly one link, reached through no symbolic link. The
 * project directory itself is not judged: it is where the operator's config
 * lives, links and all.
 *
 * @public
 */
export const checkDestination = async (
  projectDir: string,
  file: string,
  uid: number | undefined = process.getuid?.()
): Promise<DestinationVerdict> => {
  if (!isConfinedRelativePath(file)) return { kind: 'link', path: file }
  const link = await linkOnTheWay(projectDir, file)
  if (link !== undefined) return { kind: 'link', path: link }
  const info = await lstat(join(projectDir, file)).catch(() => undefined)
  if (info === undefined) return { kind: 'ok' }
  if (!info.isFile() || info.nlink !== 1) return { kind: 'not-plain' }
  // Ownership cannot survive a rename: the new file would belong to whoever
  // runs the command, so another account's file is refused rather than taken.
  return uid !== undefined && info.uid !== uid ? { kind: 'foreign' } : { kind: 'ok' }
}

/**
 * Whether an existing file at `path` belongs to another account than the one
 * running the command; an absent file belongs to nobody.
 *
 * @public
 */
export const belongsToAnotherAccount = async (
  path: string,
  uid: number | undefined = process.getuid?.()
): Promise<boolean> => {
  const info = await lstat(path).catch(() => undefined)
  return info !== undefined && uid !== undefined && info.uid !== uid
}

/** The mode a new file is created with, before the umask: what an editor creates. */
const NEW_FILE_MODE = 0o644

/**
 * Replace one file through a temporary file beside it, renamed over it. The
 * temporary file takes the replaced file's mode bits (a new file is 0644 under
 * the umask), and `beforeRename` runs last, to re-check the destination.
 *
 * @public
 */
export const replaceFile = async (
  destination: string,
  bytes: Uint8Array,
  options: {
    readonly rename?: (from: string, to: string) => Promise<void>
    readonly beforeRename?: () => Promise<void>
    /** Runs again just before an in-place write; defaults to `beforeRename`. */
    readonly beforeInPlace?: () => Promise<void>
    /** The project folder: missing folders are created under it one at a time. */
    readonly root?: string
  } = {}
): Promise<void> => {
  const existing = await lstat(destination).catch(() => undefined)
  await (options.root === undefined
    ? mkdir(dirname(destination), { recursive: true })
    : createFoldersInside(options.root, dirname(destination)))
  const temporary = `${destination}.${String(process.pid)}.${String(Date.now())}.restore`
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 })
    await chmod(
      temporary,
      existing === undefined ? NEW_FILE_MODE & ~umaskOf() : existing.mode & 0o7777
    )
    await options.beforeRename?.()
    await (options.rename ?? renameFile)(temporary, destination).catch(async (error: unknown) => {
      if (!isBindMountRefusal(error)) throw error
      // A file bind-mounted on its own (`-v ./app.yaml:/app/app.yaml`) cannot
      // be renamed over: it is re-checked and written in place, which keeps
      // its mode and its owner.
      await (options.beforeInPlace ?? options.beforeRename)?.()
      await writeFile(destination, bytes)
    })
  } finally {
    await rm(temporary, { force: true })
  }
}

/**
 * Create the folders from `root` down to `folder` that are missing, one
 * component at a time, each checked after it is made not to be a link and to
 * stay inside `root`: the same jail for a folder as for a file. A component
 * that already exists was judged by the caller's own checks.
 */
export const createFoldersInside = async (root: string, folder: string): Promise<void> => {
  const inside = relative(root, folder)
  if (inside === '') return
  if (!isConfinedRelativePath(inside)) throw new Error(`${inside} is outside the project`)
  const parts = inside.split(sep)
  for (const [index] of parts.entries()) {
    const path = join(root, ...parts.slice(0, index + 1))
    if ((await lstat(path).catch(() => undefined)) !== undefined) continue
    await mkdir(path)
    const made = await lstat(path)
    if (made.isSymbolicLink() || !made.isDirectory()) {
      throw new Error(`${relative(root, path)} is not a folder of the project`)
    }
  }
}

/** A destination that stopped being one a write may replace, between the check and the write. */
export class DestinationRefused extends Error {
  readonly verdict: Exclude<DestinationVerdict, { readonly kind: 'ok' }>
  readonly file: string
  constructor(verdict: Exclude<DestinationVerdict, { readonly kind: 'ok' }>, file: string) {
    super(`${file} cannot be replaced (${verdict.kind})`)
    this.verdict = verdict
    this.file = file
  }
}

/**
 * Throw {@link DestinationRefused} unless `file` is still one a write may
 * replace: absent, or a regular file with one link and the same owner, with no
 * link on the way.
 *
 * @public
 */
export const requireReplaceable = async (projectDir: string, file: string): Promise<void> => {
  const verdict = await checkDestination(projectDir, file)
  if (verdict.kind !== 'ok') throw new DestinationRefused(verdict, file)
}

/** Whether a rename failed because the destination is a mount point of its own. */
export const isBindMountRefusal = (error: unknown): boolean => {
  const code = (error as { readonly code?: unknown } | undefined)?.code
  return code === 'EXDEV' || code === 'EBUSY'
}

/** A temporary file a restore or a config write leaves beside its destination. */
const leftoverPattern = (name: string): RegExp =>
  new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(\\d+)\\.\\d+\\.restore$`)

/**
 * Remove the `<file>.<pid>.<digits>.restore` siblings of `destination` that a
 * process no longer running left behind (an interrupted restore). Only a
 * regular file or a link (never followed) is removed: a folder or anything
 * else bearing such a name is left alone, as is a running process's file. The
 * sweep never fails: a leftover it cannot remove is left for the next one.
 *
 * @param alive - Whether a process id is running
 * @public
 */
export const sweepRestoreLeftovers = async (
  destination: string,
  alive: (pid: number) => boolean
): Promise<void> => {
  const pattern = leftoverPattern(basename(destination))
  const names = await readdir(dirname(destination)).catch(() => [])
  await Promise.all(
    names.map(async (name) => {
      const pid = pattern.exec(name)?.[1]
      if (pid === undefined || alive(Number(pid))) return
      const path = join(dirname(destination), name)
      const info = await lstat(path).catch(() => undefined)
      if (info === undefined || !(info.isFile() || info.isSymbolicLink())) return
      await unlink(path).catch(() => undefined)
    })
  )
}

/** The process umask, read without changing it. */
const umaskOf = (): number => {
  const mask = process.umask(0)
  process.umask(mask)
  return mask
}

/** What a sequential write did. */
export interface WriteOutcome {
  readonly written: readonly string[]
  readonly notWritten: readonly string[]
  /** Why it stopped, when it did. */
  readonly failure?: string
}

/** Write one file of the version, re-checking the path for links and owners last. */
const writeOne = async (
  sourceDir: string,
  projectDir: string,
  file: string,
  rename: (from: string, to: string) => Promise<void>
): Promise<void> => {
  const bytes = await readRegularFile(join(sourceDir, file))
  if (bytes === undefined) throw new Error(`the version's copy of ${file} could not be read`)
  await replaceFile(join(projectDir, file), bytes, {
    rename,
    root: projectDir,
    beforeRename: async () => {
      const verdict = await checkDestination(projectDir, file)
      if (verdict.kind === 'link') throw new Error(`${verdict.path} became a link`)
      if (verdict.kind === 'not-plain') throw new Error(`${file} is no longer a plain file`)
      if (verdict.kind === 'foreign') throw new Error(`${file} belongs to another account`)
    },
  })
}

/**
 * Write `files` of the version at `sourceDir` over the project, one at a time
 * in path order, stopping at the first that fails. Nothing is deleted.
 *
 * @param rename - The rename step, replaceable to prove a failure part way
 * @public
 */
export const writeSequentially = async (
  sourceDir: string,
  projectDir: string,
  files: readonly string[],
  rename: (from: string, to: string) => Promise<void> = renameFile
): Promise<WriteOutcome> => {
  const ordered = files.toSorted()
  // Inside the reported flow, and never a stop: a leftover it cannot remove
  // is only left for the next restore.
  await Promise.all(
    ordered.map((file) =>
      sweepRestoreLeftovers(join(projectDir, file), isProcessRunning).catch(() => undefined)
    )
  )
  for (const [index, file] of ordered.entries()) {
    try {
      await writeOne(sourceDir, projectDir, file, rename)
    } catch (error) {
      return {
        written: ordered.slice(0, index),
        notWritten: ordered.slice(index),
        failure: error instanceof Error ? error.message : String(error),
      }
    }
  }
  return { written: ordered, notWritten: [] }
}
