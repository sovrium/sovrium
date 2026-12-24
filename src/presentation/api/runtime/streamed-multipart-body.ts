/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A multipart post carrying files, read as it arrives: a form's answers, or a
 * comment with its files. Shared by the form and comment routes.
 *
 * Each file part is written to a spool of its own (the `UploadSpools` port) slice by
 * slice and counted against its field's cap as the bytes arrive, so a file
 * past the cap is refused while it is still arriving and memory holds a slice,
 * the content judge's sample and the text fields, whatever the files weigh. A
 * stored file is handed to the store as the spool's `Blob`, read as a stream.
 *
 * The text answers are held in memory, so together they are bounded by what
 * a JSON post of the same form may carry (`API_BODY_LIMIT_BYTES`): past it the
 * read stops, and the post is refused rather than taken without them.
 *
 * Every spool of a request is removed once its route has answered
 * ({@link withFormSpools}), whatever the answer.
 */

import { appendToSample, emptySample, sampleOf } from '@/domain/kernel/identity/byte-sample'
import { uploadSpoolDirOf } from '@/domain/models/process-env/upload-spool'
import {
  getRequestClientIp,
  getRequestTrustedClientIp,
} from '@/presentation/api/middleware/client-ip'
import { apiBodyLimitBytes } from '@/presentation/api/middleware/request-body-limit'
import {
  createMultipartParser,
  multipartBoundaryOf,
  type MultipartEvent,
} from '@/presentation/api/runtime/multipart-stream'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { readUploadBody } from '@/presentation/api/runtime/upload-body'
import type {
  UploadHolding,
  UploadLedgerShape,
  UploadOpenRefusal,
} from '@/application/ports/services/upload-ledger'
import type { UploadSpool, UploadSpoolsShape } from '@/application/ports/services/upload-spools'
import type { ByteSample } from '@/domain/kernel/identity/attachment-content-type'
import type { StreamingSample } from '@/domain/kernel/identity/byte-sample'
import type { Context } from 'hono'

/**
 * A posted file whose bytes wait in a spool on disk. It is a `File` to every
 * reader of the body, and carries the sample of its two ends the content
 * judge reads, so admitting it never reads it whole.
 */
export class SpooledFormFile extends File {
  readonly #content: Blob
  readonly sample: ByteSample

  constructor(
    content: Blob,
    part: { readonly name: string; readonly type: string },
    sample: ByteSample
  ) {
    super([], part.name, { type: part.type })
    this.#content = content
    this.sample = sample
  }

  /** The bytes as the store reads them: the spool, streamed from disk. */
  get content(): Blob {
    return this.#content
  }

  override get size(): number {
    return this.#content.size
  }

  override arrayBuffer(): Promise<ArrayBuffer> {
    return this.#content.arrayBuffer()
  }

  override bytes(): Promise<Uint8Array<ArrayBuffer>> {
    return this.#content.bytes()
  }

  override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    return this.#content.stream()
  }

  override text(): Promise<string> {
    return this.#content.text()
  }

  override slice(start?: number, end?: number, contentType?: string): Blob {
    return this.#content.slice(start, end, contentType)
  }
}

/** How reading a form's multipart post ended. */
export type FormBodyRead =
  | { readonly kind: 'read'; readonly fields: Record<string, unknown> }
  /** A file passed its field's cap while it arrived: the rest was never read. */
  | { readonly kind: 'too-large'; readonly field: string; readonly size: number }
  /**
   * The files, with what the uploads in progress reserved, would pass
   * `STORAGE_MAX_TOTAL_SIZE`: the rest was never read.
   */
  | { readonly kind: 'quota' }
  /** Refused at its first file byte: too many uploads from its address, or the spool cap is full. */
  | { readonly kind: 'refused'; readonly refusal: UploadOpenRefusal }
  /** The text answers passed what a form post may carry in text: the rest was never read. */
  | { readonly kind: 'text-too-large' }
  /** More file parts than the route takes: the next one was never read. */
  | { readonly kind: 'too-many-files' }
  /** The body passed the most the route reads of it: the rest was never read. */
  | { readonly kind: 'body-too-large' }
  /** A body that is not the multipart it claims, or that did not arrive whole. */
  | { readonly kind: 'unreadable' }

/** What a body's files are received by: the ledger of uploads in progress, and the spools. */
export interface MultipartReceivers {
  readonly ledger: UploadLedgerShape
  readonly spools: UploadSpoolsShape
}

/**
 * Whether files of `bytes` in all, beside what the uploads in progress
 * reserved, would pass `STORAGE_MAX_TOTAL_SIZE`: the caller's quota rule.
 */
export type ExceedsQuota = (bytes: number) => boolean

/** The spools a request opened, removed once its route has answered. */
const requestSpools = new WeakMap<Request, readonly UploadSpool[]>()

/** The request's place among the uploads in progress, given back once its route has answered. */
const requestHoldings = new WeakMap<Request, UploadHolding>()

const rememberSpool = (c: Context, spool: UploadSpool): void => {
  requestSpools.set(c.req.raw, [...(requestSpools.get(c.req.raw) ?? []), spool])
}

/** The handlers {@link withFormSpools} built: the form routes that spool a body as it arrives. */
const spoolingHandlers = new WeakSet<object>()

/**
 * Whether `handler` is a form route that spools its body as it arrives: what
 * the admission line's list of streamed routes (`streamed-uploads.ts`) is
 * checked against, so a new form route taking files cannot be left off it.
 */
export const spoolsItsFormBody = (handler: unknown): boolean =>
  typeof handler === 'function' && spoolingHandlers.has(handler)

/**
 * Run a form route, then remove every spool its body opened: a file is
 * stored, or refused, before the route answers, and nothing of it is kept.
 */
export const withFormSpools = (
  handler: (c: Context) => Promise<Response>
): ((c: Context) => Promise<Response>) => {
  const spooling = async (c: Context): Promise<Response> => {
    try {
      return await handler(c)
    } finally {
      const spools = requestSpools.get(c.req.raw) ?? []
      requestSpools.delete(c.req.raw)
      await Promise.all(spools.map((spool) => spool.discard()))
      // Given back once its files are stored and catalogued, or refused.
      requestHoldings.get(c.req.raw)?.release()
      requestHoldings.delete(c.req.raw)
    }
  }
  spoolingHandlers.add(spooling)
  return spooling
}

/** One file part as it arrives: its field, its spool and its sample so far. */
interface ArrivingFile {
  readonly field: string
  readonly name: string
  readonly type: string
  readonly spool: UploadSpool
  sample: StreamingSample
}

/** Add a value under `name`, as a repeated key collects into an array. */
const withValue = (
  fields: Record<string, unknown>,
  name: string,
  value: unknown
): Record<string, unknown> => {
  const existing = fields[name]
  if (existing === undefined) return { ...fields, [name]: value }
  return { ...fields, [name]: Array.isArray(existing) ? [...existing, value] : [existing, value] }
}

/** A file part that starts: a spool of its own, removed once the route answered. */
const arrivingFile = async (
  c: Context,
  part: Extract<MultipartEvent, { kind: 'file-start' }>,
  spools: UploadSpoolsShape
): Promise<ArrivingFile> => {
  const spool = await spools.open(uploadSpoolDirOf(requestEnv(c)))
  rememberSpool(c, spool)
  return {
    field: part.name,
    name: part.filename,
    type: part.contentType,
    spool,
    sample: emptySample,
  }
}

type Stop = Exclude<FormBodyRead, { kind: 'read' }>

/** The fields read so far, the file arriving, and the bytes the fields and the files took. */
interface TakerState {
  fields: Record<string, unknown>
  file: ArrivingFile | undefined
  textBytes: number
  fileBytes: number
  files: number
}

/**
 * Why the uploads in progress stop a form's next `slice` bytes, its files now
 * `fileBytes` long, or `undefined`: past `STORAGE_MAX_TOTAL_SIZE` with what
 * the others reserved (`507`), or past the spool cap while others hold it (`503`).
 */
const inProgressStop = (
  held: { readonly exceedsQuota: ExceedsQuota; readonly holding: UploadHolding },
  fileBytes: number,
  slice: number
): Stop | undefined => {
  if (held.exceedsQuota(fileBytes + held.holding.othersReserved())) return { kind: 'quota' }
  return held.holding.reserve(slice) === 'spool-full'
    ? { kind: 'refused', refusal: 'spool-full' }
    : undefined
}

/**
 * What one body is read under: each field's file cap, the text bound, the
 * quota, and its place among the uploads in progress, opened at the
 * first file byte and the same one after (or the refusal of it).
 */
interface TakerLimits {
  readonly capOf: (field: string) => number | undefined
  /** The most file parts the route takes; none when unset. */
  readonly maxFiles: number | undefined
  readonly maxTextBytes: number
  readonly exceedsQuota: ExceedsQuota
  readonly holding: () => UploadHolding | UploadOpenRefusal
  /** Where each file part's bytes wait while they arrive. */
  readonly spools: UploadSpoolsShape
}

/** An arrived file part, its spool closed: the file the route reads. */
const spooledFile = async (file: ArrivingFile): Promise<SpooledFormFile> =>
  new SpooledFormFile(await file.spool.finish(), file, sampleOf(file.sample))

/** Whether `count` file parts pass the route's bound, when it set one. */
const pastFileBound = (maxFiles: number | undefined, count: number): boolean =>
  maxFiles !== undefined && count > maxFiles

/** What takes the events of one body: the fields so far, and the file arriving. */
const createFormEventTaker = (c: Context, limits: TakerLimits) => {
  const { capOf, maxTextBytes } = limits
  const state: TakerState = { fields: {}, file: undefined, textBytes: 0, fileBytes: 0, files: 0 }
  const finishFile = async (): Promise<void> => {
    const { file } = state
    if (file === undefined) return
    state.file = undefined
    state.fields = withValue(state.fields, file.field, await spooledFile(file))
  }
  const takeData = async (bytes: Uint8Array): Promise<Stop | undefined> => {
    const { file } = state
    if (file === undefined) return undefined
    file.sample = appendToSample(file.sample, bytes)
    const cap = capOf(file.field)
    if (cap !== undefined && file.sample.length > cap) {
      return { kind: 'too-large', field: file.field, size: file.sample.length }
    }
    // A form becomes an upload in progress with its first file byte: one without a file never is.
    const holding = limits.holding()
    if (typeof holding === 'string') return { kind: 'refused', refusal: holding }
    state.fileBytes += bytes.byteLength
    const stop = inProgressStop(
      { exceedsQuota: limits.exceedsQuota, holding },
      state.fileBytes,
      bytes.byteLength
    )
    if (stop === undefined) await file.spool.write(bytes)
    return stop
  }
  const take = async (event: MultipartEvent): Promise<Stop | undefined> => {
    switch (event.kind) {
      case 'field':
        state.textBytes += event.name.length + event.value.length
        if (state.textBytes > maxTextBytes) return { kind: 'text-too-large' }
        state.fields = withValue(state.fields, event.name, event.value)
        return undefined
      case 'file-start':
        state.files += 1
        if (pastFileBound(limits.maxFiles, state.files)) return { kind: 'too-many-files' }
        state.file = await arrivingFile(c, event, limits.spools)
        return undefined
      case 'file-data':
        return takeData(event.bytes)
      case 'file-end':
        await finishFile()
        return undefined
    }
  }
  return { take, fields: () => state.fields }
}

/**
 * What a route may add to a read: the storage quota (none by default), how
 * many file parts it takes, and the most bytes of the whole body it reads. A
 * route with no bound leaves the body to its own limit.
 */
export interface MultipartBounds {
  readonly exceedsQuota?: ExceedsQuota
  readonly maxFiles?: number
  readonly maxBodyBytes?: number
}

/**
 * Read a form's multipart post as it arrives. `capOf` names the largest file
 * a field takes: a file past it stops the read there. `receivers` are the
 * ledger of uploads in progress and the spools, resolved by the caller
 * (`uploadReceivers`); `bounds` what the route adds ({@link MultipartBounds}).
 */
export const readMultipartFormBody = async (
  c: Context,
  capOf: (field: string) => number | undefined,
  receivers: MultipartReceivers,
  bounds: MultipartBounds = {}
): Promise<FormBodyRead> => {
  const boundary = multipartBoundaryOf(c.req.header('content-type'))
  if (boundary === undefined) return { kind: 'unreadable' }
  // A form with files is one upload among those in progress, from its first file byte: only
  // the body tells whether it carries one, and a form without files spools nothing to count.
  const holding = (): UploadHolding | UploadOpenRefusal => {
    const held = requestHoldings.get(c.req.raw)
    if (held !== undefined) return held
    const opened = receivers.ledger.open({
      address: getRequestTrustedClientIp(c) ?? getRequestClientIp(c),
    })
    if (typeof opened !== 'string') requestHoldings.set(c.req.raw, opened)
    return opened
  }
  const maxTextBytes = apiBodyLimitBytes(requestEnv(c))
  const parser = createMultipartParser(boundary, maxTextBytes)
  const taker = createFormEventTaker(c, {
    capOf,
    maxFiles: bounds.maxFiles,
    maxTextBytes,
    exceedsQuota: bounds.exceedsQuota ?? (() => false),
    holding,
    spools: receivers.spools,
  })
  const read = { bytes: 0 }
  const end = await readUploadBody<Stop>(c, async (slice) => {
    read.bytes += slice.byteLength
    if (bounds.maxBodyBytes !== undefined && read.bytes > bounds.maxBodyBytes) {
      return { kind: 'body-too-large' }
    }
    const events = parser.feed(slice)
    if ('kind' in events) {
      return events.fieldTooLong === true ? { kind: 'text-too-large' } : { kind: 'unreadable' }
    }
    // Each event is taken before the next, as each slice is.
    for (const event of events) {
      const stop = await taker.take(event)
      if (stop !== undefined) return stop
    }
    return undefined
  })
  if (end.kind === 'stopped') return end.reason
  if (end.kind !== 'ended' || parser.end() !== undefined) return { kind: 'unreadable' }
  return { kind: 'read', fields: taker.fields() }
}
