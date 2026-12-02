/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where an upload's bytes wait while they arrive: a file of their own in a
 * private directory of this process, in the system's temporary directory
 * (`TMPDIR`), written slice by slice, so memory holds one slice at a time
 * whatever the file's size.
 *
 * Nothing in it is ever visible as a stored file. The caps are counted, and
 * the content is judged, while the bytes arrive; only a complete upload that
 * passed them is handed to the store, as a `Blob` the store reads as a stream.
 * The spool is removed whatever the outcome: stored, refused, cut, or
 * abandoned by its client.
 */

import { lstatSync, mkdirSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readUploadSpoolMaxBytes, uploadSpoolDirOf } from '@/domain/models/process-env/upload-spool'
import { PRIVATE_DIRECTORY_MODE } from '@/infrastructure/filesystem/private-modes'
import { logError } from '@/infrastructure/logging/logger'
import { writeContentToHandle } from './upload-content'

/** An upload being spooled. */
export interface UploadSpool {
  /** Append one slice; it is on disk once the promise resolves. */
  readonly write: (slice: Uint8Array) => Promise<void>
  /** Close the spool once every slice is written: the upload, as a `Blob` read from disk. */
  readonly finish: () => Promise<Blob>
  /** Remove the spool. Never fails: a file left behind is in the temporary directory. */
  readonly discard: () => Promise<void>
}

/**
 * Refuse a spool directory another user could reach: it must be a real
 * directory (not a link to one), owned by this process's user, with no
 * permission for its group or anyone else. A directory that fails is never
 * written in, and the upload fails with the reason.
 */
export const assertPrivateSpoolDirectory = async (directory: string): Promise<void> => {
  const problem = spoolDirectoryProblem(await lstat(directory))
  if (problem !== undefined) {
    throw new Error(`the upload spool directory ${directory} ${problem}`)
  }
}

/** Why `found` makes a spool directory another user could reach, or `undefined`. */
const spoolDirectoryProblem = (found: {
  readonly isSymbolicLink: () => boolean
  readonly isDirectory: () => boolean
  readonly uid: number
  readonly mode: number
}): string | undefined => {
  const uid = process.getuid?.()
  if (found.isSymbolicLink()) return 'is a symbolic link'
  if (!found.isDirectory()) return 'is not a directory'
  if (uid !== undefined && found.uid !== uid) return 'is owned by another user'
  return (found.mode & 0o077) !== 0 ? 'is open to other users' : undefined
}

/**
 * The start's check of the upload spool: `UPLOAD_SPOOL_MAX_BYTES` must be a
 * cap, and `UPLOAD_SPOOL_DIR`, when named, a directory only this process's
 * user can open. A directory that does not exist yet is created private. A
 * failure refuses the start with a message naming the variable or the path.
 * Each spool checks the directory again (`openUploadSpool`).
 *
 * @throws Error naming what is wrong
 */
export const validateUploadSpoolEnv = (env: Readonly<Record<string, string | undefined>>): void => {
  const max = readUploadSpoolMaxBytes(env)
  if (max.kind === 'invalid') throw new Error(max.message)
  const directory = uploadSpoolDirOf(env)
  if (directory === undefined) return
  mkdirSync(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
  const problem = spoolDirectoryProblem(lstatSync(directory))
  if (problem !== undefined) throw new Error(`the upload spool directory ${directory} ${problem}`)
}

/** The directory this process spools in, once created: see {@link uploadSpoolDirectory}. */
const processDirectory: { pending: Promise<string> | undefined } = { pending: undefined }

/**
 * The directory every spool of this process is written in: a fresh one of its
 * own in the system's temporary directory (`TMPDIR`), created on the first
 * upload with `mkdtemp`, so no other process or user chose it, and checked
 * before use. A failure to create it is retried on the next upload.
 */
export const uploadSpoolDirectory = (): Promise<string> => {
  const pending =
    processDirectory.pending ??
    mkdtemp(join(tmpdir(), 'sovrium-uploads-')).then(async (directory) => {
      await assertPrivateSpoolDirectory(directory)
      return directory
    })
  processDirectory.pending = pending
  pending.catch(() => {
    if (processDirectory.pending === pending) processDirectory.pending = undefined
  })
  return pending
}

/**
 * Remove a spool file, logging with its cause one that cannot be removed. The
 * request is not failed for it: its answer is already decided, and the file
 * sits in this process's own private directory, readable by nobody else.
 */
const removeSpoolFile = (path: string): Promise<void> =>
  unlink(path).catch((cause: unknown) => {
    logError(`[buckets] an upload's temporary file could not be removed: ${path}`, cause)
  })

/** A directory a caller named, created private when absent, and checked either way. */
const namedSpoolDirectory = async (directory: string): Promise<string> => {
  await mkdir(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
  await assertPrivateSpoolDirectory(directory)
  return directory
}

/** A fresh spool file in `home`, created by this process alone. */
const createSpoolFile = async (home: string) => {
  const path = join(home, `${crypto.randomUUID()}.upload`)
  return { path, handle: await open(path, 'wx', 0o600) }
}

const isMissing = (cause: unknown): boolean =>
  (cause as { readonly code?: unknown } | undefined)?.code === 'ENOENT'

/**
 * A fresh spool file in this process's own directory. The directory is made
 * again, with the same checks, when it has gone: the system's
 * temporary-directory cleaner may remove it under a server idle for days.
 */
const createInProcessDirectory = async () => {
  const gone = uploadSpoolDirectory()
  return createSpoolFile(await gone).catch(async (cause: unknown) => {
    if (!isMissing(cause)) throw cause
    // Uploads that found it gone together make one new directory, not one each.
    if (processDirectory.pending === gone) processDirectory.pending = undefined
    return createSpoolFile(await uploadSpoolDirectory())
  })
}

/**
 * Open a fresh spool, readable and writable by this process alone: in this
 * process's own directory, or in `directory` when one is named.
 */
export const openUploadSpool = async (directory?: string): Promise<UploadSpool> => {
  const { path, handle } = await (directory === undefined
    ? createInProcessDirectory()
    : createSpoolFile(await namedSpoolDirectory(directory)))
  const closed = { done: false }
  const close = async (): Promise<void> => {
    if (closed.done) return
    closed.done = true
    await handle.close()
  }
  return {
    write: (slice) => writeContentToHandle(handle, slice),
    finish: async () => {
      await close()
      return Bun.file(path)
    },
    discard: async () => {
      // A handle that fails to close is already released by the runtime; the removal below is what matters.
      await close().catch(() => undefined)
      await removeSpoolFile(path)
    },
  }
}
