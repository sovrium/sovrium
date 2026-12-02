/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The requests of one SFTP session (`sftp-session.ts` opens it).
 *
 * - ssh2's SFTP client never calls back an operation whose connection died;
 *   it only emits `close`. Every operation is raced against the session's
 *   loss (`close`, `end`), so a dead connection fails the step at once
 *   rather than at the deadline.
 * - Reads and writes go in chunks of at most 32 KiB, and a download stops as
 *   soon as it passes its bound: never more than the bound and one chunk is
 *   read. Its bytes are copied into one buffer sized from the size the
 *   server gives for the open file (`download-buffer.ts`).
 * - An upload is written under its temporary name, then renamed; a write
 *   that fails on a connection still open removes the temporary file.
 * - A rename asks whether the new name is taken (`lstat`, so a symbolic link
 *   counts as taken even when it points nowhere) and fails without
 *   sending the rename when it is: a server that is not OpenSSH may replace
 *   the target.
 * - A listing skips an entry whose name is longer than 1,024 characters and
 *   stops reading past 8 MiB of names, as the FTP adapter does.
 */

import { TransferFailed } from '@/application/ports/services/file-transfer'
import { remoteDirectoryOf } from '@/domain/models/app/automations/actions/transfer/transfer-path-service'
import { createDownloadBuffer } from './download-buffer'
import { MAX_LISTING_BYTES } from './ftp-session'
import type { SessionProgress, SftpSession } from './sftp-session'
import type {
  RemoteEntry,
  TransferAnswer,
  TransferRequest,
} from '@/application/ports/services/file-transfer'
import type { Stats } from 'ssh2'

const fail = (stage: TransferFailed['stage'], sent: boolean, message: string): TransferFailed =>
  new TransferFailed({ stage, sent, message })

/** The largest read or write sent in one SFTP request. */
const CHUNK_BYTES = 32 * 1024

/** The longest entry name a listing keeps; a longer one is skipped. */
const MAX_ENTRY_NAME = 1024

const TAKEN = 'a file already has that name on the server; it was left untouched'

/** SFTP status codes the adapter reads (`SSH_FX_*`). */
const NO_SUCH_FILE = 2

/** One SFTP call, failed at once when the connection is lost. */
const call = <A>(
  session: SftpSession,
  run: (callback: (error: Error | undefined | null, value?: A) => void) => void
): Promise<A> =>
  Promise.race([
    session.lost,
    new Promise<A>((resolve, reject) => {
      run((error, value) => (error ? reject(error) : resolve(value as A)))
    }),
  ])

const codeOf = (error: unknown): number | undefined => {
  const code = (error as { readonly code?: unknown } | undefined)?.code
  return typeof code === 'number' ? code : undefined
}

/** A failure the server answered, or the loss of the connection, as a transfer failure. */
const answered = (error: unknown, sent: boolean, what: string): TransferFailed => {
  if (error instanceof TransferFailed) return error
  return fail(
    'remote',
    sent,
    codeOf(error) === NO_SUCH_FILE
      ? `${what}: no such file or directory`
      : `${what}: refused by the server`
  )
}

/**
 * Whether `path` answers `look` (`stat` follows a symbolic link, `lstat`
 * reads the link itself); "no such file" is `false`, any other refusal fails.
 */
const answers = async (
  session: SftpSession,
  path: string,
  look: 'stat' | 'lstat'
): Promise<boolean> => {
  try {
    await call<Stats>(session, (done) => session.sftp[look](path, done))
    return true
  } catch (error) {
    if (error instanceof TransferFailed) throw error
    if (codeOf(error) === NO_SUCH_FILE) return false
    throw answered(error, false, 'the server could not say whether the file exists')
  }
}

/** Whether a directory (or a link to one) is at `path`, for the directories an upload creates. */
const exists = (session: SftpSession, path: string): Promise<boolean> =>
  answers(session, path, 'stat')

/** Whether ANYTHING holds the name `path`: a file, a directory, or a link, even a dangling one. */
const nameTaken = (session: SftpSession, path: string): Promise<boolean> =>
  answers(session, path, 'lstat')

const createDirectories = async (session: SftpSession, directories: readonly string[]) => {
  for (const directory of directories) {
    if (!(await exists(session, directory))) {
      await call<void>(session, (done) => session.sftp.mkdir(directory, done)).catch((error) => {
        throw answered(error, false, 'a directory could not be created')
      })
    }
  }
}

const writeAll = async (session: SftpSession, handle: Buffer, bytes: Uint8Array) => {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let offset = 0; offset < buffer.length; offset += CHUNK_BYTES) {
    const length = Math.min(CHUNK_BYTES, buffer.length - offset)
    await call<void>(session, (done) =>
      session.sftp.write(handle, buffer, offset, length, offset, done)
    )
  }
}

/** Rename over an existing file: the atomic extension when offered, else remove then rename. */
const replaceInto = async (session: SftpSession, from: string, to: string) => {
  try {
    await call<void>(session, (done) => session.sftp.ext_openssh_rename(from, to, done))
    return
  } catch (error) {
    if (error instanceof TransferFailed) throw error
    if (!(error instanceof Error) || !error.message.includes('does not support')) throw error
  }
  if (await nameTaken(session, to)) {
    await call<void>(session, (done) => session.sftp.unlink(to, done))
  }
  await call<void>(session, (done) => session.sftp.rename(from, to, done))
}

/** Remove a temporary file the step wrote; a lost connection fails the call at once, ignored. */
const removeTemporary = async (session: SftpSession, temporary: string): Promise<void> => {
  await call<void>(session, (done) => session.sftp.unlink(temporary, done)).catch(() => undefined)
}

const upload = async (
  session: SftpSession,
  request: Extract<TransferRequest, { kind: 'upload' }>,
  progress: SessionProgress
): Promise<TransferAnswer> => {
  await createDirectories(session, request.createDirectories)
  if (!request.replace && (await nameTaken(session, request.remote))) {
    throw fail('exists', false, TAKEN)
  }
  progress.sent = true
  const handle = await call<Buffer>(session, (done) =>
    session.sftp.open(request.temporary, 'wx', done)
  ).catch((error) => {
    throw answered(
      error,
      true,
      `the file could not be created in ${remoteDirectoryOf(request.remote)}`
    )
  })
  try {
    await writeAll(session, handle, request.bytes)
  } catch (error) {
    await call<void>(session, (done) => session.sftp.close(handle, done)).catch(() => undefined)
    // On a connection still open the temporary file goes; on a lost one the call fails at once.
    await removeTemporary(session, request.temporary)
    throw answered(error, true, 'the file could not be written')
  }
  await call<void>(session, (done) => session.sftp.close(handle, done)).catch(() => undefined)
  try {
    if (request.replace) await replaceInto(session, request.temporary, request.remote)
    else
      await call<void>(session, (done) =>
        session.sftp.rename(request.temporary, request.remote, done)
      )
  } catch (error) {
    // The temporary file goes; the name the step was given keeps what it held.
    await removeTemporary(session, request.temporary)
    if (error instanceof TransferFailed) throw error
    throw request.replace
      ? answered(error, true, 'the uploaded file could not be renamed to its name')
      : fail('exists', true, TAKEN)
  }
  return { kind: 'uploaded', size: request.bytes.byteLength }
}

const download = async (
  session: SftpSession,
  request: Extract<TransferRequest, { kind: 'download' }>
): Promise<TransferAnswer> => {
  const handle = await call<Buffer>(session, (done) =>
    session.sftp.open(request.remote, 'r', done)
  ).catch((error) => {
    throw answered(error, true, 'the file could not be opened')
  })
  // The size the server gives for the open file sizes the buffer; one 32 KiB scratch is reused.
  const announced = await call<Stats>(session, (done) => session.sftp.fstat(handle, done)).then(
    (stats) => stats.size,
    () => undefined
  )
  const held = createDownloadBuffer(request.maxBytes, announced)
  const scratch = Buffer.alloc(CHUNK_BYTES)
  let received = 0
  try {
    for (;;) {
      const length = Math.min(CHUNK_BYTES, request.maxBytes + 1 - received)
      const bytesRead = await call<number>(session, (done) =>
        session.sftp.read(handle, scratch, 0, length, received, (error, count) =>
          done(error, count)
        )
      ).catch((error) => {
        throw answered(error, true, 'the file could not be read')
      })
      if (bytesRead === 0) break
      received += bytesRead
      if (!held.add(scratch.subarray(0, bytesRead))) {
        throw fail('too-large', true, `the file is larger than ${String(request.maxBytes)} bytes`)
      }
    }
  } finally {
    await call<void>(session, (done) => session.sftp.close(handle, done)).catch(() => undefined)
  }
  return { kind: 'downloaded', bytes: held.bytes() }
}

const entryOf = (entry: { readonly filename: string; readonly attrs: Stats }): RemoteEntry => ({
  name: entry.filename,
  type: entry.attrs.isDirectory() ? 'directory' : entry.attrs.isFile() ? 'file' : 'other',
  size: entry.attrs.size,
  modifiedAt: entry.attrs.mtime > 0 ? new Date(entry.attrs.mtime * 1000) : undefined,
})

type DirectoryEntry = { readonly filename: string; readonly attrs: Stats }

/** One READDIR answer, or `undefined` at the end of the directory. */
const readBatch = (session: SftpSession, handle: Buffer) =>
  call<readonly DirectoryEntry[]>(session, (done) =>
    session.sftp.readdir(handle, done as never)
  ).catch((error) => {
    if (codeOf(error) === 1) return undefined
    throw answered(error, false, 'the directory could not be read')
  })

/** Whether a listing keeps an entry: not `.` or `..`, a name of at most 1,024 characters. */
const keeps = ({ filename }: DirectoryEntry): boolean =>
  filename !== '.' && filename !== '..' && filename.length <= MAX_ENTRY_NAME

/**
 * The entries of a directory, one READDIR answer at a time, until `limit`
 * entries were kept or the names read pass 8 MiB (`budget.cut`).
 */
async function* entriesOf(
  session: SftpSession,
  handle: Buffer,
  limit: number,
  budget: { nameBytes: number; cut: boolean }
): AsyncGenerator<RemoteEntry> {
  let kept = 0
  while (kept < limit) {
    const batch = await readBatch(session, handle)
    if (batch === undefined || batch.length === 0) return
    for (const entry of batch) {
      budget.nameBytes += Buffer.byteLength(entry.filename)
      if (budget.nameBytes > MAX_LISTING_BYTES) {
        budget.cut = true
        return
      }
      if (!keeps(entry)) continue
      yield entryOf(entry)
      kept += 1
      if (kept >= limit) return
    }
  }
}

const list = async (
  session: SftpSession,
  request: Extract<TransferRequest, { kind: 'list' }>
): Promise<TransferAnswer> => {
  const handle = await call<Buffer>(session, (done) =>
    session.sftp.opendir(request.remote, done)
  ).catch((error) => {
    throw answered(error, false, 'the directory could not be opened')
  })
  const budget = { nameBytes: 0, cut: false }
  try {
    // One entry past the bound is read, to tell a full directory from a cut one.
    const entries = await Array.fromAsync(
      entriesOf(session, handle, request.maxScanned + 1, budget)
    )
    return {
      kind: 'listed',
      entries: entries.slice(0, request.maxScanned),
      cut: budget.cut || entries.length > request.maxScanned,
    }
  } finally {
    await call<void>(session, (done) => session.sftp.close(handle, done)).catch(() => undefined)
  }
}

/** Make the one request on an open session. */
export const sftpRequest = async (
  session: SftpSession,
  request: TransferRequest,
  progress: SessionProgress
): Promise<TransferAnswer> => {
  switch (request.kind) {
    case 'upload':
      return upload(session, request, progress)
    case 'download':
      progress.sent = true
      return download(session, request)
    case 'list':
      return list(session, request)
    case 'rename':
      if (await nameTaken(session, request.to)) throw fail('exists', false, TAKEN)
      progress.sent = true
      await call<void>(session, (done) =>
        session.sftp.rename(request.from, request.to, done)
      ).catch((error) => {
        throw answered(error, true, 'the file could not be renamed')
      })
      return { kind: 'done' }
    case 'delete':
      progress.sent = true
      await call<void>(session, (done) => session.sftp.unlink(request.remote, done)).catch(
        (error) => {
          throw answered(error, true, 'the file could not be removed')
        }
      )
      return { kind: 'done' }
  }
}
