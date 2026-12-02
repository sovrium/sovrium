/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An upload received as it arrives, on both upload routes: the multipart
 * `POST` and the signed `PUT`.
 *
 * Each slice of the file is counted against the caps, sampled for the content
 * judge, and written to the upload's spool (`upload-spool.ts`) before the next
 * is read, so memory holds a slice, the judge's sample, and nothing more. A
 * cap passed — the file's size cap, a signed URL's `maxSize`, the room
 * `STORAGE_MAX_TOTAL_SIZE` leaves — stops the read there and is answered while
 * the client is still sending. Only a complete upload is handed to the store;
 * the spool is removed on every road (`Effect.acquireRelease`), so nothing
 * partial is ever kept.
 *
 * Whatever the request line, the headers and the session decide is refused
 * before the body is read, by the route; only what the body itself decides
 * (its type judged by its content, its name, its size when it declares none)
 * waits for the bytes.
 */

import { Data, Effect } from 'effect'
import {
  quotaVerdictOf,
  type StorageRoom,
} from '@/application/use-cases/buckets/bucket-file-programs'
import { appendToSample, emptySample, sampleOf } from '@/domain/kernel/identity/byte-sample'
import { uploadSpoolDirOf } from '@/domain/models/process-env/upload-spool'
import { logError } from '@/infrastructure/logging/logger'
import { processUploadLedger } from '@/infrastructure/storage/upload-ledger-live'
import { openUploadSpool, type UploadSpool } from '@/infrastructure/storage/upload-spool'
import {
  getRequestClientIp,
  getRequestTrustedClientIp,
} from '@/presentation/api/middleware/client-ip'
import { payloadTooLarge, storageErrorBody } from '@/presentation/api/runtime/auth-helpers'
import { requestLogAttributes } from '@/presentation/api/runtime/context-helpers'
import {
  createMultipartParser,
  MAX_TOTAL_FIELD_BYTES,
  multipartBoundaryOf,
  type MultipartEvent,
} from '@/presentation/api/runtime/multipart-stream'
import {
  readUploadBody,
  unfinishedBodyResponse,
  type UploadBodyEnd,
} from '@/presentation/api/runtime/upload-body'
import type { UploadHolding, UploadOpenRefusal } from '@/application/ports/services/upload-ledger'
import type { ByteSample } from '@/domain/kernel/identity/attachment-content-type'
import type { StreamingSample } from '@/domain/kernel/identity/byte-sample'
import type { Context } from 'hono'

/** The spool could not be opened, written or closed: the server's own failure. */
export class UploadSpoolError extends Data.TaggedError('UploadSpoolError')<{
  readonly cause: unknown
}> {}

/**
 * A spool for this request, in `UPLOAD_SPOOL_DIR` when one is named, removed
 * once the request is answered, whatever the answer.
 */
export const acquireUploadSpool = Effect.acquireRelease(
  Effect.tryPromise({
    try: () => openUploadSpool(uploadSpoolDirOf(process.env)),
    catch: (cause) => new UploadSpoolError({ cause }),
  }),
  // effect-promise: total -- `discard` catches every failure: a spool it cannot remove sits in the temporary directory.
  (spool) => Effect.promise(() => spool.discard())
)

/** The spooled upload, closed and ready to be read by the store. */
export const finishedSpool = (spool: UploadSpool): Effect.Effect<Blob, UploadSpoolError> =>
  Effect.tryPromise({
    try: () => spool.finish(),
    catch: (cause) => new UploadSpoolError({ cause }),
  })

/**
 * This upload's place in the process's ledger of uploads in progress, opened
 * before its body is read and given back once the request has answered
 * (`Effect.acquireRelease`), whatever the answer: a stored file is given back
 * only after the catalogue recorded it. `undefined` is the refusal answered
 * instead (`429` past the per-address bound, `503` past the spool cap).
 */
export const acquireUploadHolding = (c: Context, declared?: number) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      processUploadLedger.open({
        address: getRequestTrustedClientIp(c) ?? getRequestClientIp(c),
        declared,
      })
    ),
    (held) => Effect.sync(() => (typeof held === 'string' ? undefined : held.release()))
  )

/**
 * The answer to an upload refused before its body was read: `429` when its
 * address has the most uploads in progress it may have, `503` when the uploads
 * in progress fill the spool cap. Both say when to come back.
 */
export const holdingRefusedResponse = (c: Context, refusal: UploadOpenRefusal): Response =>
  refusal === 'too-many'
    ? c.json(
        storageErrorBody('Too many uploads in progress from this address', 'RATE_LIMITED'),
        429,
        { 'Retry-After': UPLOAD_RETRY_AFTER_SECONDS }
      )
    : spoolFull(c)

/** Seconds a refused upload is told to wait before it comes back. */
const UPLOAD_RETRY_AFTER_SECONDS = '5'

/** The `503` of an upload the spool cap refuses: the server is busy receiving others. */
const spoolFull = (c: Context): Response =>
  c.json(
    storageErrorBody(
      'The server is receiving other uploads. Try again shortly.',
      'SERVICE_UNAVAILABLE'
    ),
    503,
    { 'Retry-After': UPLOAD_RETRY_AFTER_SECONDS }
  )

/** A cap the bytes passed while they arrived. */
export type CapPassed =
  | { readonly kind: 'too-large'; readonly size: number }
  | { readonly kind: 'quota'; readonly projected: number; readonly cap: number }
  | { readonly kind: 'spool-full' }

/**
 * The caps counted as the bytes arrive: the largest file accepted, the room
 * the quota leaves, and the upload's holding in the ledger: the quota counts
 * what the others reserved, and each slice is reserved before it is written.
 */
export interface UploadCaps {
  readonly maxBytes: number | undefined
  readonly room: StorageRoom | undefined
  readonly holding?: UploadHolding | undefined
}

/** A file as it arrived: its size, and the sample of its two ends the content judge reads. */
export interface ReceivedFile {
  readonly size: number
  readonly sample: ByteSample
}

/** Why the read of an upload stopped before its end, on the route's own grounds. */
type StopReason<R> =
  | { readonly kind: 'cap'; readonly passed: CapPassed }
  | { readonly kind: 'spool-failed'; readonly cause: unknown }
  | { readonly kind: 'malformed' }
  | { readonly kind: 'fields-too-large' }
  | { readonly kind: 'refused'; readonly reason: R }

/** How receiving an upload ended, short of the whole file. */
export type Unreceived<R> =
  StopReason<R> | Extract<UploadBodyEnd<never>, { kind: 'cut' | 'broken' }>

/** The size a request declares in `Content-Length`, or `undefined` when it declares none. */
export const declaredBodyLength = (c: Context): number | undefined => {
  const header = c.req.header('content-length')
  if (header === undefined || !/^\d+$/.test(header.trim())) return undefined
  return Number(header.trim())
}

/**
 * The cap a body DECLARED to be `declared` bytes passes, judged as the bytes
 * would be once they arrived, so it can be refused before any of it is read.
 * Sound only where the whole body is the file (the signed upload): a multipart
 * body also carries its envelope, its fields and any file part past the first.
 */
export const capPassedByDeclaredLength = (
  declared: number | undefined,
  caps: UploadCaps
): Extract<Unreceived<never>, { readonly kind: 'cap' }> | undefined => {
  if (declared === undefined) return undefined
  if (caps.maxBytes !== undefined && declared > caps.maxBytes) {
    return { kind: 'cap', passed: { kind: 'too-large', size: declared } }
  }
  // What the uploads in progress reserved counts, as it does while the bytes arrive.
  const quota = quotaVerdictOf(caps.room, declared + processUploadLedger.reserved())
  return quota.kind === 'exceeded'
    ? { kind: 'cap', passed: { kind: 'quota', projected: quota.projected, cap: quota.cap } }
    : undefined
}

/** Counts, samples and spools one file's bytes, slice by slice. */
const createFileReceiver = (spool: UploadSpool | undefined, caps: UploadCaps) => {
  const state: { sample: StreamingSample } = { sample: emptySample }
  return {
    take: async (bytes: Uint8Array): Promise<StopReason<never> | undefined> => {
      state.sample = appendToSample(state.sample, bytes)
      const size = state.sample.length
      if (caps.maxBytes !== undefined && size > caps.maxBytes) {
        return { kind: 'cap', passed: { kind: 'too-large', size } }
      }
      const quota = quotaVerdictOf(caps.room, size + (caps.holding?.othersReserved() ?? 0))
      if (quota.kind === 'exceeded') {
        return {
          kind: 'cap',
          passed: { kind: 'quota', projected: quota.projected, cap: quota.cap },
        }
      }
      if (caps.holding?.reserve(bytes.byteLength) === 'spool-full') {
        return { kind: 'cap', passed: { kind: 'spool-full' } }
      }
      if (spool === undefined) return undefined
      return spool.write(bytes).then(
        () => undefined,
        (cause: unknown) => ({ kind: 'spool-failed', cause }) as const
      )
    },
    received: (): ReceivedFile => ({ size: state.sample.length, sample: sampleOf(state.sample) }),
  }
}

/** The raw body of a signed upload, received whole, or why it was not. */
export const receiveRawUpload = async (
  c: Context,
  spool: UploadSpool,
  caps: UploadCaps
): Promise<ReceivedFile | Unreceived<never>> => {
  const receiver = createFileReceiver(spool, caps)
  const end = await readUploadBody(c, receiver.take)
  if (end.kind === 'ended') return receiver.received()
  return end.kind === 'stopped' ? end.reason : end
}

/** A multipart upload received whole: its text fields, and its `file` part when it had one. */
export interface ReceivedMultipart {
  readonly fields: ReadonlyMap<string, string>
  readonly file:
    (ReceivedFile & { readonly name: string; readonly declaredType: string }) | undefined
}

/** What the multipart receiver is told: where the file goes, the caps, and the name check. */
export interface MultipartReceiving<R> {
  /** The spool for the file; absent, the file is counted and sampled, never kept. */
  readonly spool: UploadSpool | undefined
  readonly caps: UploadCaps
  /** A refusal of the file's name, answered as soon as its part begins. */
  readonly refuseName: (name: string) => R | undefined
}

/**
 * What takes the events of one body: the fields kept, the first `file` part
 * received. Only that part is the upload; any other file part is read past.
 */
const createEventTaker = <R>(receiving: MultipartReceiving<R>) => {
  const fields = new Map<string, string>()
  const state: {
    file: { readonly name: string; readonly declaredType: string } | undefined
    receiver: ReturnType<typeof createFileReceiver> | undefined
    inFile: boolean
    fieldBytes: number
  } = { file: undefined, receiver: undefined, inFile: false, fieldBytes: 0 }
  const startFile = (
    event: Extract<MultipartEvent, { kind: 'file-start' }>
  ): StopReason<R> | undefined => {
    if (event.name !== 'file' || state.file !== undefined) return undefined
    const refused = receiving.refuseName(event.filename)
    if (refused !== undefined) return { kind: 'refused', reason: refused }
    state.file = { name: event.filename, declaredType: event.contentType }
    state.receiver = createFileReceiver(receiving.spool, receiving.caps)
    state.inFile = true
    return undefined
  }
  const take = async (event: MultipartEvent): Promise<StopReason<R> | undefined> => {
    switch (event.kind) {
      case 'field':
        state.fieldBytes += Buffer.byteLength(event.name) + Buffer.byteLength(event.value)
        if (state.fieldBytes > MAX_TOTAL_FIELD_BYTES) return { kind: 'fields-too-large' }
        fields.set(event.name, event.value)
        return undefined
      case 'file-end':
        state.inFile = false
        return undefined
      case 'file-data':
        return state.inFile ? state.receiver?.take(event.bytes) : undefined
      case 'file-start':
        return startFile(event)
    }
  }
  const received = (): ReceivedMultipart => {
    const { file, receiver } = state
    return {
      fields,
      file:
        file === undefined || receiver === undefined
          ? undefined
          : { ...file, ...receiver.received() },
    }
  }
  return { take, received }
}

/**
 * A multipart upload received whole, or why it was not. The `path` field may
 * come before the file or after it: the fields are read to the body's end.
 */
export const receiveMultipartUpload = async <R>(
  c: Context,
  receiving: MultipartReceiving<R>
): Promise<ReceivedMultipart | Unreceived<R>> => {
  const boundary = multipartBoundaryOf(c.req.header('content-type'))
  if (boundary === undefined) return { fields: new Map(), file: undefined }
  const parser = createMultipartParser(boundary)
  const taker = createEventTaker(receiving)
  const end = await readUploadBody<StopReason<R>>(c, async (slice) => {
    const events = parser.feed(slice)
    if ('kind' in events) return { kind: 'malformed' }
    // Each event is taken before the next, as each slice is.
    for (const event of events) {
      const stop = await taker.take(event)
      if (stop !== undefined) return stop
    }
    return undefined
  })
  if (end.kind === 'stopped') return end.reason
  if (end.kind !== 'ended') return end
  if (parser.end() !== undefined) return { kind: 'malformed' }
  return taker.received()
}

/** Whether a receipt is the upload received whole. */
export const isReceived = <A extends object, R>(receipt: A | Unreceived<R>): receipt is A =>
  !('kind' in receipt)

/** The 507 an upload past the room `STORAGE_MAX_TOTAL_SIZE` leaves earns. */
const quotaExceeded = (c: Context, passed: Extract<CapPassed, { kind: 'quota' }>): Response =>
  c.json(
    storageErrorBody(
      `Storage quota exceeded: ${passed.projected} > ${passed.cap} bytes`,
      'QUOTA_EXCEEDED'
    ),
    507
  )

/**
 * The answer to an upload not received whole, but for a refused name and a
 * file past its size cap, which each route words itself (`tooLarge`).
 */
export const unreceivedResponse = <R>(
  c: Context,
  unreceived: Unreceived<R>,
  answer: {
    readonly tooLarge: (size: number) => Response
    readonly refused: (reason: R) => Response
  }
): Response => {
  switch (unreceived.kind) {
    case 'cap':
      if (unreceived.passed.kind === 'spool-full') return spoolFull(c)
      return unreceived.passed.kind === 'quota'
        ? quotaExceeded(c, unreceived.passed)
        : answer.tooLarge(unreceived.passed.size)
    case 'refused':
      return answer.refused(unreceived.reason)
    case 'malformed':
      return c.json(storageErrorBody('The upload is not a well-formed form', 'BAD_REQUEST'), 400)
    case 'fields-too-large':
      return payloadTooLarge(c, 'The form fields of the upload are larger than any upload sends')
    case 'spool-failed':
      logError(
        '[buckets] an upload could not be spooled',
        unreceived.cause,
        requestLogAttributes(c)
      )
      return c.json(storageErrorBody('Upload failed', 'STORAGE_ERROR'), 500)
    case 'cut':
    case 'broken':
      return unfinishedBodyResponse(c, unreceived)
  }
}
