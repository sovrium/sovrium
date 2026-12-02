/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The requests of one FTP session (`ftp-session.ts` opens it, [internal ref] D4).
 *
 * - One file per call: `uploadFrom`, `downloadTo`, `list`, `rename`, `remove`;
 *   never `uploadFromDir` or `downloadToDir`.
 * - An upload is sent from the bytes the step holds, never copied first, and
 *   a write that fails on a connection still open removes its `.part` file.
 * - A download stops as soon as it passes its bound, its bytes copied into
 *   one buffer sized from the server's `SIZE` answer (`download-buffer.ts`).
 * - A rename asks whether the new name is taken and fails without sending the
 *   rename when it is: some servers replace the target. `SIZE` answers for a
 *   file; a server that does not implement it, or answers `550` (which a
 *   directory gets too), is asked `MDTM`, then the listing of the parent
 *   directory, where a directory of that name counts as taken.
 */

import { posix } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { FileType, type Client, type FileInfo } from 'basic-ftp'
import { TransferFailed } from '@/application/ports/services/file-transfer'
import { createDownloadBuffer } from './download-buffer'
import { replyCode } from './ftp-session'
import type { SessionProgress } from './sftp-session'
import type {
  RemoteEntry,
  TransferAnswer,
  TransferRequest,
} from '@/application/ports/services/file-transfer'

const fail = (stage: TransferFailed['stage'], sent: boolean, message: string): TransferFailed =>
  new TransferFailed({ stage, sent, message })

const TAKEN = 'a file already has that name on the server; it was left untouched'

const answered = (error: unknown, sent: boolean, what: string): TransferFailed => {
  if (error instanceof TransferFailed) return error
  const code = replyCode(error)
  return code === undefined
    ? fail('connection-lost', sent, `${what}: the connection to the server was lost`)
    : fail('remote', sent, `${what}: the server answered ${String(code)}`)
}

/** The answers that leave a question open: none here (`550`), or not implemented (`500`, `502`, `504`). */
const INCONCLUSIVE = new Set([500, 502, 504, 550])

const UNSURE = 'the server could not say whether the file exists'

/**
 * `true` when `ask` answered, `false` when its answer leaves the question
 * open (see {@link INCONCLUSIVE}); any other answer fails.
 */
const answersYes = async (ask: () => Promise<unknown>): Promise<boolean> => {
  try {
    await ask()
    return true
  } catch (error) {
    if (INCONCLUSIVE.has(replyCode(error) ?? 0)) return false
    throw answered(error, false, UNSURE)
  }
}

/**
 * Whether anything holds the name `path`: `SIZE`, then `MDTM`, then the
 * listing of its parent directory, where a file, a directory or a link of
 * that name counts. A parent that cannot be listed fails.
 */
const exists = async (client: Client, path: string): Promise<boolean> => {
  if (await answersYes(() => client.size(path))) return true
  if (await answersYes(() => client.lastMod(path))) return true
  const entries = await client.list(posix.dirname(path)).catch((error: unknown) => {
    throw answered(error, false, UNSURE)
  })
  const name = posix.basename(path)
  return entries.some((entry) => entry.name === name)
}

/** The step's bytes as a stream, the same memory: no copy. */
const streamOf = (bytes: Uint8Array): Readable =>
  Readable.from([Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)])

/** Remove a temporary file the step wrote, when the connection is still open to do so. */
const removeTemporary = async (client: Client, temporary: string): Promise<void> => {
  if (client.closed) return
  await client.remove(temporary, true).catch(() => undefined)
}

const upload = async (
  client: Client,
  request: Extract<TransferRequest, { kind: 'upload' }>,
  progress: SessionProgress
): Promise<TransferAnswer> => {
  for (const directory of request.createDirectories) {
    await client.sendIgnoringError(`MKD ${directory}`)
  }
  if (!request.replace && (await exists(client, request.remote))) {
    throw fail('exists', false, TAKEN)
  }
  progress.sent = true
  try {
    await client.uploadFrom(streamOf(request.bytes), request.temporary)
  } catch (error) {
    await removeTemporary(client, request.temporary)
    throw answered(error, true, 'the file could not be written')
  }
  try {
    if (request.replace && (await exists(client, request.remote))) {
      await client.remove(request.remote)
    } else if (!request.replace && (await exists(client, request.remote))) {
      throw fail('exists', true, TAKEN)
    }
    await client.rename(request.temporary, request.remote)
  } catch (error) {
    await removeTemporary(client, request.temporary)
    throw answered(error, true, 'the uploaded file could not be renamed to its name')
  }
  return { kind: 'uploaded', size: request.bytes.byteLength }
}

const download = async (
  client: Client,
  request: Extract<TransferRequest, { kind: 'download' }>
): Promise<TransferAnswer> => {
  // The announced size sizes the buffer; a server that answers no SIZE gets a growing one.
  const announced = await client.size(request.remote).catch(() => undefined)
  const chunks = createDownloadBuffer(request.maxBytes, announced)
  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      callback(chunks.add(chunk) ? undefined : new Error('over the bound'))
    },
  })
  try {
    await client.downloadTo(sink, request.remote)
  } catch (error) {
    if (chunks.over()) {
      throw fail('too-large', true, `the file is larger than ${String(request.maxBytes)} bytes`)
    }
    throw answered(error, true, 'the file could not be read')
  }
  return { kind: 'downloaded', bytes: chunks.bytes() }
}

const entryOf = (info: FileInfo): RemoteEntry => ({
  name: info.name,
  type:
    info.type === FileType.Directory ? 'directory' : info.type === FileType.File ? 'file' : 'other',
  size: info.size,
  modifiedAt: info.modifiedAt,
})

const list = async (
  client: Client,
  request: Extract<TransferRequest, { kind: 'list' }>
): Promise<TransferAnswer> => {
  const infos = await client.list(request.remote).catch((error: unknown) => {
    throw answered(error, false, 'the directory could not be listed')
  })
  const named = infos.filter((info) => info.name !== '.' && info.name !== '..')
  return {
    kind: 'listed',
    entries: named.slice(0, request.maxScanned).map(entryOf),
    cut: named.length > request.maxScanned,
  }
}

const rename = async (
  client: Client,
  request: Extract<TransferRequest, { kind: 'rename' }>,
  progress: SessionProgress
): Promise<TransferAnswer> => {
  if (await exists(client, request.to)) throw fail('exists', false, TAKEN)
  progress.sent = true
  await client.rename(request.from, request.to).catch((error: unknown) => {
    throw answered(error, true, 'the file could not be renamed')
  })
  return { kind: 'done' }
}

/** Make the one request on an open session. */
export const ftpRequest = async (
  client: Client,
  request: TransferRequest,
  progress: SessionProgress
): Promise<TransferAnswer> => {
  switch (request.kind) {
    case 'upload':
      return upload(client, request, progress)
    case 'download':
      progress.sent = true
      return download(client, request)
    case 'list':
      return list(client, request)
    case 'rename':
      return rename(client, request, progress)
    case 'delete':
      progress.sent = true
      await client.remove(request.remote).catch((error: unknown) => {
        throw answered(error, true, 'the file could not be removed')
      })
      return { kind: 'done' }
  }
}
