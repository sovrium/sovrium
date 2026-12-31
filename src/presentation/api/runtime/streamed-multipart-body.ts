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

import { formValuesLeaveOutTooMany } from '@/domain/kernel/format/form-left-out-numbers'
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
import { SpooledFormFile } from '@/presentation/api/runtime/spooled-form-file'
import { readUploadBody } from '@/presentation/api/runtime/upload-body'
import type {
  UploadHolding,
  UploadLedgerShape,
  UploadOpenRefusal,
} from '@/application/ports/services/upload-ledger'
import type { UploadSpool, UploadSpoolsShape } from '@/application/ports/services/upload-spools'
import type { StreamingSample } from '@/domain/kernel/identity/byte-sample'
import type { Context } from 'hono'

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
  /** The text answers passed what a form post may carry in text, in length or in the numbers their JSON leaves out. */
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
const requestSpools = new WeakMap<Request, Set<UploadSpool>>()

/** The request's place among the uploads in progress, given back once its route has answered. */
const requestHoldings = new WeakMap<Request, UploadHolding>()

const rememberSpool = (c: Context, spool: UploadSpool): void => {
  const opened = requestSpools.get(c.req.raw)
  if (opened === undefined) requestSpools.set(c.req.raw, new Set([spool]))
  else opened.add(spool)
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
      const spools = Array.from(requestSpools.get(c.req.raw) ?? [])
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

/** The values read so far under each name: any name is data, `constructor` included. */
type FieldValues = Map<string, unknown[]>

/** Add a value under `name`. */
const addValue = (fields: FieldValues, name: string, value: unknown): void => {
  const sent = fields.get(name)
  if (sent === undefined) fields.set(name, [value])
  // eslint-disable-next-line no-restricted-syntax -- a sender chooses how many fields a post carries: copying the list for each would cost their square
  else sent.push(value)
}

/** The fields as a route reads them: a repeated name collects its values into an array. */
const fieldsOf = (fields: FieldValues): Record<string, unknown> =>
  Object.fromEntries(
    Array.from(fields, ([name, sent]) => [name, sent.length === 1 ? sent[0] : sent])
  )

type FileStart = Extract<MultipartEvent, { kind: 'file-start' }>

/** A file part that starts: a spool of its own, removed once the route answered. */
const arrivingFile = async (
  c: Context,
  part: FileStart,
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

/** Whether a route takes the file part starting under `name`, or why its read stops there. */
type TakesFile<S> = (name: string) => S | undefined

/** The fields read so far, the file arriving, and the files taken. */
interface TakerState {
  readonly fields: FieldValues
  file: ArrivingFile | undefined
  fileBytes: number
  files: number
}

/**
 * Why the uploads in progress stop a form's next `slice` bytes, its files now
 * `fileBytes` long, or `undefined`: past `STORAGE_MAX_TOTAL_SIZE` with what
 * the others reserved (`507`), or past the spool cap while others hold it (`503`).
 */
const inProgressStop = (
  limits: Pick<TakerLimits<unknown>, 'exceedsQuota' | 'holding'>,
  fileBytes: number,
  slice: number
): Stop | undefined => {
  // A form becomes an upload in progress with its first file byte: one without a file never is.
  const holding = limits.holding()
  if (typeof holding === 'string') return { kind: 'refused', refusal: holding }
  if (limits.exceedsQuota(fileBytes + holding.othersReserved())) return { kind: 'quota' }
  return holding.reserve(slice) === 'spool-full'
    ? { kind: 'refused', refusal: 'spool-full' }
    : undefined
}

/**
 * What one body is read under: each field's file cap, the text bound, the
 * quota, and its place among the uploads in progress, opened at the
 * first file byte and the same one after (or the refusal of it).
 */
interface TakerLimits<S> {
  readonly capOf: (field: string) => number | undefined
  /** The most file parts the route takes; none when unset. */
  readonly maxFiles: number | undefined
  readonly takesFile: TakesFile<S> | undefined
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

const NOTHING_TAKEN = { file: undefined, fileBytes: 0, files: 0 } as const

/** The text of one body, counted as it arrives: its values, and the parts that name no file. */
const createTextCount = (maxTextBytes: number): ((length: number) => Stop | undefined) => {
  const read = { bytes: 0 }
  return (length) => {
    read.bytes += length
    return read.bytes > maxTextBytes ? { kind: 'text-too-large' } : undefined
  }
}

/** Why the file part starting under `name`, the `count`th of its body, is not taken. */
const fileRefusal = <S>(
  limits: TakerLimits<S>,
  name: string,
  count: number
): Stop | S | undefined =>
  limits.takesFile?.(name) ??
  (pastFileBound(limits.maxFiles, count) ? { kind: 'too-many-files' } : undefined)

/** What takes the events of one body: the fields so far, and the file arriving. */
const createFormEventTaker = <S>(c: Context, limits: TakerLimits<S>) => {
  const state: TakerState = { ...NOTHING_TAKEN, fields: new Map() }
  const takeText = createTextCount(limits.maxTextBytes)
  const finishFile = async (): Promise<void> => {
    const { file } = state
    if (file === undefined) return
    state.file = undefined
    addValue(state.fields, file.field, await spooledFile(file))
  }
  const takeData = async (bytes: Uint8Array): Promise<Stop | undefined> => {
    const { file } = state
    if (file === undefined) return takeText(bytes.byteLength)
    file.sample = appendToSample(file.sample, bytes)
    const cap = limits.capOf(file.field)
    if (cap !== undefined && file.sample.length > cap) {
      return { kind: 'too-large', field: file.field, size: file.sample.length }
    }
    state.fileBytes += bytes.byteLength
    const stop = inProgressStop(limits, state.fileBytes, bytes.byteLength)
    if (stop === undefined) await file.spool.write(bytes)
    return stop
  }
  const startFile = async (part: FileStart): Promise<Stop | S | undefined> => {
    state.files += 1
    const refused = fileRefusal(limits, part.name, state.files)
    if (refused === undefined) state.file = await arrivingFile(c, part, limits.spools)
    return refused
  }
  const take = async (event: MultipartEvent): Promise<Stop | S | undefined> => {
    switch (event.kind) {
      case 'field': {
        const stop = takeText(event.name.length + event.value.length)
        if (stop === undefined) addValue(state.fields, event.name, event.value)
        return stop
      }
      case 'file-start':
        // A file input left empty sends a part that names no file: no answer, whatever its name.
        if (limits.takesFile !== undefined && event.filename === '') {
          return takeText(event.name.length)
        }
        return startFile(event)
      case 'file-data':
        return takeData(event.bytes)
      case 'file-end':
        await finishFile()
        return undefined
    }
  }
  return { take, fields: () => fieldsOf(state.fields) }
}

/**
 * What a route may add to a read: the storage quota (none by default), how
 * many file parts it takes, which ones it takes by name, and the most bytes of
 * the whole body it reads. A route with no bound leaves the body to its own limit.
 */
export interface MultipartBounds<S = never> {
  readonly exceedsQuota?: ExceedsQuota
  readonly maxFiles?: number
  /** Asked as each named file part starts; a part naming no file is then read as no answer. */
  readonly takesFile?: TakesFile<S>
  readonly maxBodyBytes?: number
}

/**
 * Read a form's multipart post as it arrives. `capOf` names the largest file
 * a field takes: a file past it stops the read there. `receivers` are the
 * ledger of uploads in progress and the spools, resolved by the caller
 * (`uploadReceivers`); `bounds` what the route adds ({@link MultipartBounds}).
 */
export const readMultipartFormBody = async <S = never>(
  c: Context,
  capOf: (field: string) => number | undefined,
  receivers: MultipartReceivers,
  bounds: MultipartBounds<S> = {}
): Promise<FormBodyRead | S> => {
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
  const taker = createFormEventTaker<S>(c, {
    capOf,
    maxFiles: bounds.maxFiles,
    takesFile: bounds.takesFile,
    maxTextBytes,
    exceedsQuota: bounds.exceedsQuota ?? (() => false),
    holding,
    spools: receivers.spools,
  })
  const read = { bytes: 0 }
  const end = await readUploadBody<Stop | S>(c, async (slice) => {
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
  const fields = taker.fields()
  // A field's text may hold JSON a route parses: held as a JSON body is, before it does.
  return formValuesLeaveOutTooMany(fields) ? { kind: 'text-too-large' } : { kind: 'read', fields }
}
