/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `multipart/form-data` body read as it arrives (RFC 7578), so a file part
 * is handed on slice by slice and never held whole.
 *
 * The parser is fed the body's slices in order and answers, for each, the
 * events it completed: a text field with its value, the start of a file part
 * (its field name, file name and declared type), a slice of the file's bytes,
 * the end of the file. It holds back only what may still be the start of a
 * delimiter, plus a part's headers and a text field's value, both capped. A
 * body that breaks the format, or that ends before its closing delimiter, is
 * malformed.
 */

import { isMultipartFormData } from '@/domain/kernel/format/media-type'
import {
  gatheredBytes,
  NO_BYTES,
  withPiece,
  type GrowingBytes,
} from '@/domain/kernel/identity/growing-bytes'

/** What one slice of the body completed. */
export type MultipartEvent =
  | { readonly kind: 'field'; readonly name: string; readonly value: string }
  | {
      readonly kind: 'file-start'
      readonly name: string
      readonly filename: string
      readonly contentType: string
    }
  | { readonly kind: 'file-data'; readonly bytes: Uint8Array }
  | { readonly kind: 'file-end' }

/** A body that is not the multipart it claims to be, with what broke it. */
export interface MultipartMalformed {
  readonly kind: 'malformed'
  readonly reason: string
  /** Set when the body broke no rule but a text field ran past the longest kept. */
  readonly fieldTooLong?: true
}

/** A part's headers longer than this are no form a browser or `curl` sends. */
const MAX_HEADER_BYTES = 16 * 1024
/**
 * The longest text field kept by default: a bucket upload's fields name a
 * storage key and a few options, far shorter. A reader whose fields are
 * answers (a form) names its own (`createMultipartParser`).
 */
const MAX_FIELD_BYTES = 64 * 1024
/**
 * The most text-field bytes, names and values together, one body may carry: a
 * form here sends a path and a few options, and many fields each under
 * {@link MAX_FIELD_BYTES} must not add up to a body held in memory.
 */
export const MAX_TOTAL_FIELD_BYTES = 256 * 1024

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** The boundary a `multipart/form-data` content type names, or `undefined`. */
export const multipartBoundaryOf = (contentType: string | undefined): string | undefined => {
  if (contentType === undefined || !isMultipartFormData(contentType)) return undefined
  const [, ...params] = contentType.split(';')
  const boundary = params
    .map((param) => param.trim())
    .find((param) => param.toLowerCase().startsWith('boundary='))
    ?.slice('boundary='.length)
  if (boundary === undefined) return undefined
  const unquoted =
    boundary.startsWith('"') && boundary.endsWith('"') ? boundary.slice(1, -1) : boundary
  return unquoted.length > 0 && unquoted.length <= 70 ? unquoted : undefined
}

/** A view of `bytes` that searches natively, without copying them. */
const asBuffer = (bytes: Uint8Array): Buffer =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

const joined = (head: Uint8Array, tail: Uint8Array): Uint8Array => {
  if (head.length === 0) return tail
  const both = new Uint8Array(head.length + tail.length)
  both.set(head)
  both.set(tail, head.length)
  return both
}

/** One `name="value"` parameter of a `Content-Disposition` header, unquoted. */
const dispositionParam = (header: string, name: string): string | undefined => {
  const pattern = new RegExp(`;\\s*${name}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^;]*))`, 'i')
  const match = pattern.exec(header)
  if (match === null) return undefined
  return match[1] === undefined ? (match[2] ?? '').trim() : match[1].replace(/\\(.)/g, '$1')
}

/** The headers of one part: its field name, its file name when it is a file, its type. */
const parsePartHeaders = (
  text: string
):
  | { readonly name: string; readonly filename: string | undefined; readonly contentType: string }
  | undefined => {
  const headers = new Map(
    text.split('\r\n').map((line) => {
      const colon = line.indexOf(':')
      return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()] as const
    })
  )
  const disposition = headers.get('content-disposition')
  if (disposition === undefined || !/^form-data\b/i.test(disposition)) return undefined
  const name = dispositionParam(disposition, 'name')
  if (name === undefined) return undefined
  return {
    name,
    filename: dispositionParam(disposition, 'filename'),
    contentType: headers.get('content-type') ?? '',
  }
}

/** The part being read: a file, or a text field gathering its value. */
type OpenPart =
  | { readonly kind: 'file' }
  | {
      readonly kind: 'field'
      readonly name: string
      /** The value's bytes so far, in one buffer however many pieces they came in. */
      readonly value: GrowingBytes
    }

/** Where the parser is in the body. */
interface ParserState {
  readonly phase: 'preamble' | 'after-delimiter' | 'headers' | 'body' | 'done'
  /** Bytes read but not yet consumed: what may still be the start of a delimiter. */
  readonly pending: Uint8Array
  readonly part: OpenPart | undefined
}

/** One step of the parser: the state it leaves, the events it completed, or the failure. */
type Step =
  | {
      readonly state: ParserState
      readonly events: readonly MultipartEvent[]
      readonly more: boolean
    }
  | MultipartMalformed

const malformed = (reason: string): MultipartMalformed => ({ kind: 'malformed', reason })

/**
 * The delimiters of one boundary (the first one, and the one that ends every
 * part), with the longest text field the body may carry.
 */
interface Delimiters {
  readonly first: Buffer
  readonly between: Buffer
  readonly maxFieldBytes: number
}

const stepPreamble = (state: ParserState, delimiters: Delimiters): Step => {
  const at = asBuffer(state.pending).indexOf(delimiters.first)
  if (at === -1) {
    const keep = state.pending.subarray(Math.max(0, state.pending.length - delimiters.first.length))
    return { state: { ...state, pending: keep }, events: [], more: false }
  }
  const pending = state.pending.subarray(at + delimiters.first.length)
  return { state: { ...state, phase: 'after-delimiter', pending }, events: [], more: true }
}

const stepAfterDelimiter = (state: ParserState): Step => {
  if (state.pending.length < 2) return { state, events: [], more: false }
  const next = decoder.decode(state.pending.subarray(0, 2))
  if (next === '--') return { state: { ...state, phase: 'done' }, events: [], more: false }
  if (next !== '\r\n') return malformed('a delimiter is followed by neither CRLF nor "--"')
  const pending = state.pending.subarray(2)
  return { state: { ...state, phase: 'headers', pending }, events: [], more: true }
}

const HEADERS_END = Buffer.from('\r\n\r\n')

const stepHeaders = (state: ParserState): Step => {
  const at = asBuffer(state.pending).indexOf(HEADERS_END)
  if (at === -1) {
    return state.pending.length > MAX_HEADER_BYTES
      ? malformed('a part carries headers longer than any form sends')
      : { state, events: [], more: false }
  }
  const headers = parsePartHeaders(decoder.decode(state.pending.subarray(0, at)))
  if (headers === undefined) return malformed('a part names no form field')
  const pending = state.pending.subarray(at + HEADERS_END.length)
  if (headers.filename === undefined) {
    const part: OpenPart = { kind: 'field', name: headers.name, value: NO_BYTES }
    return { state: { phase: 'body', pending, part }, events: [], more: true }
  }
  const start: MultipartEvent = {
    kind: 'file-start',
    name: headers.name,
    filename: headers.filename,
    contentType: headers.contentType,
  }
  return { state: { phase: 'body', pending, part: { kind: 'file' } }, events: [start], more: true }
}

/** `bytes` added to the open part: a file's slice as an event, a field's to its value. */
const partBytes = (
  part: OpenPart | undefined,
  bytes: Uint8Array
): { readonly part: OpenPart | undefined; readonly events: readonly MultipartEvent[] } => {
  if (part === undefined || bytes.length === 0) return { part, events: [] }
  if (part.kind === 'file') return { part, events: [{ kind: 'file-data', bytes }] }
  // The first piece is copied: it is a view of the body's own slice, kept until the part ends.
  const piece = part.value.length === 0 ? bytes.slice() : bytes
  return { part: { ...part, value: withPiece(part.value, piece) }, events: [] }
}

const stepBody = (state: ParserState, delimiters: Delimiters): Step => {
  const at = asBuffer(state.pending).indexOf(delimiters.between)
  const safe = at === -1 ? state.pending.length - (delimiters.between.length - 1) : at
  const added = partBytes(state.part, state.pending.subarray(0, Math.max(0, safe)))
  if (added.part?.kind === 'field' && added.part.value.length > delimiters.maxFieldBytes) {
    return { ...malformed('a text field is longer than any form field kept'), fieldTooLong: true }
  }
  if (at === -1) {
    const pending = state.pending.subarray(Math.max(0, safe))
    return { state: { ...state, pending, part: added.part }, events: added.events, more: false }
  }
  const closing: readonly MultipartEvent[] =
    added.part?.kind === 'field'
      ? [
          {
            kind: 'field',
            name: added.part.name,
            value: decoder.decode(gatheredBytes(added.part.value)),
          },
        ]
      : [{ kind: 'file-end' }]
  const pending = state.pending.subarray(at + delimiters.between.length)
  return {
    state: { phase: 'after-delimiter', pending, part: undefined },
    events: [...added.events, ...closing],
    more: true,
  }
}

const step = (state: ParserState, delimiters: Delimiters): Step => {
  switch (state.phase) {
    case 'preamble':
      return stepPreamble(state, delimiters)
    case 'after-delimiter':
      return stepAfterDelimiter(state)
    case 'headers':
      return stepHeaders(state)
    case 'body':
      return stepBody(state, delimiters)
    case 'done':
      return { state, events: [], more: false }
  }
}

/** Run steps until the pending bytes can complete nothing more. */
const runSteps = (
  from: ParserState,
  delimiters: Delimiters
):
  | { readonly state: ParserState; readonly events: readonly MultipartEvent[] }
  | MultipartMalformed => {
  const events: MultipartEvent[] = []
  let state = from
  while (true) {
    const next = step(state, delimiters)
    if ('kind' in next) return next
    // eslint-disable-next-line no-restricted-syntax -- a sender chooses how many parts one slice completes: copying the list for each would cost their square
    events.push(...next.events)
    if (!next.more) return { state: next.state, events }
    ;({ state } = next)
  }
}

/** A parser for one body: feed it the slices in order, then tell it the body ended. */
export interface MultipartParser {
  readonly feed: (slice: Uint8Array) => readonly MultipartEvent[] | MultipartMalformed
  /** `undefined` when the body closed with its final delimiter, the failure otherwise. */
  readonly end: () => MultipartMalformed | undefined
}

/**
 * A streaming parser for a body whose content type names `boundary`; a text
 * field longer than `maxFieldBytes` ({@link MAX_FIELD_BYTES} by default)
 * makes the body malformed.
 */
export const createMultipartParser = (
  boundary: string,
  maxFieldBytes: number = MAX_FIELD_BYTES
): MultipartParser => {
  const delimiters: Delimiters = {
    first: Buffer.from(encoder.encode(`--${boundary}`)),
    between: Buffer.from(encoder.encode(`\r\n--${boundary}`)),
    maxFieldBytes,
  }
  const current: { state: ParserState } = {
    state: { phase: 'preamble', pending: new Uint8Array(0), part: undefined },
  }
  return {
    feed: (slice) => {
      const pending = joined(current.state.pending, slice)
      const ran = runSteps({ ...current.state, pending }, delimiters)
      if ('kind' in ran) return ran
      current.state = ran.state
      return ran.events
    },
    end: () =>
      current.state.phase === 'done' ? undefined : malformed('the body ended before its last part'),
  }
}
