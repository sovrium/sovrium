/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { isMultipartFormData } from '@/domain/kernel/format/media-type'
import {
  gatheredBytes,
  NO_BYTES,
  withPiece,
  type GrowingBytes,
} from '@/domain/kernel/identity/growing-bytes'
import { apiBodyLimitBytes } from '@/presentation/api/middleware/request-body-limit'
import {
  createMultipartParser,
  multipartBoundaryOf,
  type MultipartEvent,
} from '@/presentation/api/runtime/multipart-stream'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { readUploadBody } from '@/presentation/api/runtime/upload-body'
import type { Context } from 'hono'

/**
 * The one binary part a `multipart/form-data` upload carries under `field`, or
 * `undefined` when the body is not multipart or that part is not a file.
 *
 * Decoded here, in the request runtime, because a multipart body has no Effect
 * Schema: the only shape a single-file upload route accepts is "a `File` under
 * this name", and anything else — a text value, a missing part, a body that does
 * not parse — is answered as absent rather than handed on unchecked.
 */
export const readMultipartFile = async (c: Context, field: string): Promise<File | undefined> => {
  const body = await c.req.parseBody().catch(() => undefined)
  const part = body?.[field]
  return part instanceof File ? part : undefined
}

/** A posted file read as it arrived: whole, larger than the route takes, or none under its name. */
export type CappedFileRead =
  | {
      readonly kind: 'file'
      readonly bytes: Uint8Array
      /** The name and the media type its part declares: what the sender says, never what it is. */
      readonly name: string
      readonly declaredType: string
    }
  /** Past the cap: the rest was never read. */
  | { readonly kind: 'too-large' }
  | { readonly kind: 'none' }

/** What takes a body's one file: the part arriving under `field`, and the last one that ended. */
const createCappedFileTaker = (field: string, maxBytes: number) => {
  const state: {
    arriving: GrowingBytes | undefined
    declared: { readonly name: string; readonly declaredType: string }
    last: Omit<Extract<CappedFileRead, { kind: 'file' }>, 'kind'> | undefined
  } = { arriving: undefined, declared: { name: '', declaredType: '' }, last: undefined }
  const take = (
    event: MultipartEvent
  ): Extract<CappedFileRead, { kind: 'too-large' }> | undefined => {
    if (event.kind === 'file-start') {
      state.arriving = event.name === field ? NO_BYTES : undefined
      state.declared = { name: event.filename, declaredType: event.contentType }
    } else if (event.kind === 'field' && event.name === field) {
      state.last = undefined
    } else if (event.kind === 'file-end' && state.arriving !== undefined) {
      state.last = { bytes: gatheredBytes(state.arriving), ...state.declared }
      state.arriving = undefined
    } else if (event.kind === 'file-data' && state.arriving !== undefined) {
      state.arriving = withPiece(state.arriving, event.bytes)
      if (state.arriving.length > maxBytes) return { kind: 'too-large' }
    }
    return undefined
  }
  return { take, file: () => state.last }
}

/**
 * The file a multipart body carries under `field`, read as it arrives and
 * never past `maxBytes`: one that is larger ends the read at the byte that
 * passes it, the rest never awaited. The whole body is held to the same size
 * beside its text, so parts under other names, which are read past, cannot
 * make it longer. Of several files under the name the last is taken. A body
 * that is no multipart form, or that does not arrive whole, carries none.
 */
export const readCappedMultipartFile = async (
  c: Context,
  field: string,
  maxBytes: number
): Promise<CappedFileRead> => {
  const boundary = multipartBoundaryOf(c.req.header('content-type'))
  if (boundary === undefined) return { kind: 'none' }
  const parser = createMultipartParser(boundary)
  const taker = createCappedFileTaker(field, maxBytes)
  const maxBodyBytes = maxBytes + apiBodyLimitBytes(requestEnv(c))
  const read = { bytes: 0 }
  const end = await readUploadBody<CappedFileRead>(c, (slice) => {
    read.bytes += slice.byteLength
    if (read.bytes > maxBodyBytes) return { kind: 'too-large' }
    const events = parser.feed(slice)
    if ('kind' in events) return { kind: 'none' }
    return events.map(taker.take).find((stop) => stop !== undefined)
  })
  if (end.kind === 'stopped') return end.reason
  const file = taker.file()
  return end.kind !== 'ended' || parser.end() !== undefined || file === undefined
    ? { kind: 'none' }
    : { kind: 'file', ...file }
}

/** A file part of the request could not be read to its end. */
class UploadedFileReadError extends Data.TaggedError('UploadedFileReadError')<{
  readonly cause: unknown
}> {}

/** The whole of an uploaded file. */
export const readUploadedBytes = (file: File) =>
  Effect.tryPromise({
    try: async () => new Uint8Array(await file.arrayBuffer()),
    catch: (cause) => new UploadedFileReadError({ cause }),
  })

/**
 * A body posted as JSON, or as `multipart/form-data` carrying files under
 * `fileField`: the JSON value, or the form's text fields (a repeated field as a
 * list), and the files. Nothing is validated here: the caller decodes `fields`
 * with its request schema. A body that does not parse reads as none, with no file.
 */
export const readJsonOrMultipartBody = async (
  c: Context,
  fileField: string
): Promise<{ readonly fields: unknown; readonly files: readonly File[] }> => {
  if (!isMultipartFormData(c.req.header('content-type'))) {
    return { fields: await c.req.json().catch(() => undefined), files: [] }
  }
  const form = await c.req.formData().catch(() => undefined)
  if (form === undefined) return { fields: undefined, files: [] }
  const files = form.getAll(fileField).filter((value): value is File => value instanceof File)
  // One pass over the parts, however many names they carry.
  const named = Map.groupBy(form.entries(), ([name]) => name)
  const fields = Object.fromEntries(
    Array.from(named)
      .filter(([name]) => name !== fileField)
      .map(([name, sent]) => {
        const values = sent.map(([, value]) => value).filter((value) => typeof value === 'string')
        return [name, values.length === 1 ? values[0] : values]
      })
  )
  return { fields, files }
}
