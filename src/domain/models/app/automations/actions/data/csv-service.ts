/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reading CSV text for the `data/parseCsv` step (RFC 4180).
 *
 * The text a step reads is untrusted (a webhook body, a partner's export), so
 * it is refused rather than guessed, and every bound is checked before the
 * thing it bounds is built:
 *
 *  1. the text's UTF-8 size is checked against `maxBytes` before a character
 *     is scanned;
 *  2. the text is then read in ONE linear scan, character by character, with
 *     no regular expression: a quoted value is copied by slices between its
 *     doubled quotes, so a text made of nothing but quotes costs its length;
 *  3. a row's values are counted as each one is read, and the scan stops at
 *     the 1001st ({@link MAX_CSV_COLUMNS});
 *  4. rows are counted as each one completes, and the scan stops at the first
 *     row past `maxRows`, before that row is built;
 *  5. the output the rows make is sized as each row completes, as the UTF-8
 *     length of its JSON text (a short row counted at the header's full width,
 *     since it is padded), and the scan stops before the row that would take
 *     it past `maxOutputBytes`, the step output bound
 *     (`SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`). Rows are built only once
 *     the whole text is read within every bound, so a refused text builds none;
 *  6. a control character other than tab, line feed and carriage return (a
 *     C0 control, DEL or a C1 control) stops the scan where it is found, named
 *     by its code point, never stripped.
 *
 * Every value stays text: `040` is the string `040`. A leading byte-order mark
 * is dropped; a line ends at LF, CRLF or a lone CR; a line holding nothing at
 * all is skipped (a quoted empty value, `""`, is a row). Rows are numbered
 * from 1 at the first line of the text, one per line end outside quotes, so a
 * value's own line breaks do not move the numbers.
 *
 * A refusal names the row or the column by number and the bound or the code
 * point, and never quotes a value of the text: the reason reaches the run's
 * error, which an operator reads and a confidential automation must not leak.
 *
 * Rows are plain objects built by `Object.fromEntries`, which writes own data
 * properties only, so no header can reach a prototype; the three header names
 * that would read as one (`__proto__`, `constructor`, `prototype`) are refused
 * anyway. They are not null-prototype objects: a template interpolating a row
 * stringifies it, and an object without `Object.prototype` throws there.
 */

import { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR } from '@/domain/models/process-env/automation-run-ceilings'
import { jsonStringBytes } from './json-size-service'

/** The most values one row may hold. */
export const MAX_CSV_COLUMNS = 1000

/** The default byte bound of the text read: 1 MiB. */
export const DEFAULT_CSV_MAX_BYTES = 1024 * 1024

/** The largest byte bound a step may set: 10 MiB. */
export const MAX_CSV_MAX_BYTES = 10 * 1024 * 1024

/** The default row bound, the header aside. */
export const DEFAULT_CSV_MAX_ROWS = 10_000

/** The largest row bound a step may set. */
export const MAX_CSV_MAX_ROWS = 100_000

/** The delimiters a step may name. */
export const CSV_DELIMITERS: readonly string[] = [',', ';', '\t', '|']

/** What a read gives: the value, or why it was refused. */
export type CsvResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

type Refusal = { readonly ok: false; readonly reason: string }

/** How the text is read; every bound already within its range. */
export interface CsvReadOptions {
  readonly header: boolean
  readonly delimiter: string
  readonly maxBytes: number
  readonly maxRows: number
  /** The step output bound the rows' JSON text is held to; absent, the dispatcher's alone. */
  readonly maxOutputBytes?: number
}

/** The rows read: objects keyed by the header, or lists of values without one. */
export interface CsvTable {
  readonly result: readonly unknown[]
  readonly count: number
  readonly columns: readonly string[]
}

const refused = (reason: string): Refusal => ({ ok: false, reason })

const QUOTE = 0x22
const LF = 0x0a
const CR = 0x0d
const TAB = 0x09
const BOM = 0xfe_ff

/** The header names that would read as an object's own machinery. */
const RESERVED_HEADER_NAMES: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
])

/** A control character other than tab, line feed and carriage return. */
const isRefusedControl = (code: number): boolean =>
  (code < 0x20 && code !== TAB && code !== LF && code !== CR) || (code >= 0x7f && code <= 0x9f)

const codePointName = (code: number): string =>
  `U+${code.toString(16).toUpperCase().padStart(4, '0')}`

const controlAt = (row: number, column: number, code: number): Refusal =>
  refused(
    `row ${String(row)}, column ${String(column)} holds the control character ${codePointName(code)}`
  )

/** One value read, and where the scan goes on. */
interface Read {
  readonly ok: true
  readonly value: string
  readonly next: number
  readonly quoted: boolean
}

/** Where a value starts, for the refusals that name it. */
interface At {
  readonly row: number
  readonly column: number
}

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- the scan walks the text once by index and appends each value and row as it completes; a functional fold would copy a character array of up to 10 MiB or the rows read so far at every row, and recursion would exhaust the stack on one long value */

const HIGH_SURROGATE_FIRST = 0xd8_00
const HIGH_SURROGATE_LAST = 0xdb_ff
const LOW_SURROGATE_FIRST = 0xdc_00
const LOW_SURROGATE_LAST = 0xdf_ff

/** Whether the code units at `index` are a surrogate pair. */
const isPairAt = (text: string, index: number): boolean => {
  const code = text.charCodeAt(index)
  const next = text.charCodeAt(index + 1)
  return (
    code >= HIGH_SURROGATE_FIRST &&
    code <= HIGH_SURROGATE_LAST &&
    next >= LOW_SURROGATE_FIRST &&
    next <= LOW_SURROGATE_LAST
  )
}

/** The UTF-8 width of one code unit that is not half of a pair (a lone surrogate encodes as U+FFFD). */
const unitWidth = (code: number): number => (code < 0x80 ? 1 : code < 0x8_00 ? 2 : 3)

/**
 * The UTF-8 size of `text` is over `max`, counted without encoding it and
 * stopping at the first byte past the bound.
 */
export const utf8LengthExceeds = (text: string, max: number): boolean => {
  if (text.length > max) return true
  if (text.length * 3 <= max) return false
  let bytes = 0
  let index = 0
  while (index < text.length) {
    const pair = isPairAt(text, index)
    bytes += pair ? 4 : unitWidth(text.charCodeAt(index))
    if (bytes > max) return true
    index += pair ? 2 : 1
  }
  return false
}

/** A quoted value from its opening quote: `""` reads `"`, and a line break is kept. */
const readQuoted = (text: string, start: number, at: At): Read | Refusal => {
  const parts: string[] = []
  let segment = start + 1
  let index = start + 1
  while (index < text.length) {
    const code = text.charCodeAt(index)
    if (code === QUOTE) {
      if (text.charCodeAt(index + 1) !== QUOTE) {
        parts.push(text.slice(segment, index))
        return { ok: true, value: parts.join(''), next: index + 1, quoted: true }
      }
      parts.push(text.slice(segment, index + 1))
      index += 2
      segment = index
    } else if (isRefusedControl(code)) {
      return controlAt(at.row, at.column, code)
    } else {
      index += 1
    }
  }
  return refused(`row ${String(at.row)} has a quote that is never closed`)
}

/** An unquoted value, up to the delimiter, a line end or the end of the text. */
const readBare = (text: string, start: number, delimiter: number, at: At): Read | Refusal => {
  let index = start
  while (index < text.length) {
    const code = text.charCodeAt(index)
    if (code === delimiter || code === LF || code === CR) break
    if (isRefusedControl(code)) return controlAt(at.row, at.column, code)
    index += 1
  }
  return { ok: true, value: text.slice(start, index), next: index, quoted: false }
}

/** The value at `start`; a closing quote must end it. */
const readValue = (text: string, start: number, delimiter: number, at: At): Read | Refusal => {
  if (text.charCodeAt(start) !== QUOTE) return readBare(text, start, delimiter, at)
  const read = readQuoted(text, start, at)
  if (!read.ok || read.next >= text.length) return read
  const after = text.charCodeAt(read.next)
  return after === delimiter || after === LF || after === CR
    ? read
    : refused(`row ${String(at.row)}, column ${String(at.column)} goes on after its closing quote`)
}

/** One row read: its values, whether it is blank, and where its line end is. */
interface Row {
  readonly ok: true
  readonly values: readonly string[]
  readonly blank: boolean
  readonly end: number
}

/** The values of the row at `start`, up to its line end or the end of the text. */
const readRow = (text: string, start: number, delimiter: number, row: number): Row | Refusal => {
  const values: string[] = []
  let quoted = false
  let index = start
  for (;;) {
    if (values.length === MAX_CSV_COLUMNS) {
      return refused(`row ${String(row)} has more than ${String(MAX_CSV_COLUMNS)} columns`)
    }
    const read = readValue(text, index, delimiter, { row, column: values.length + 1 })
    if (!read.ok) return read
    values.push(read.value)
    quoted = quoted || read.quoted
    index = read.next
    if (index >= text.length || text.charCodeAt(index) !== delimiter) break
    index += 1
  }
  const blank = values.length === 1 && values[0] === '' && !quoted
  return { ok: true, values, blank, end: index }
}

/** How many code units the line end at `index` takes: CRLF two, LF or a lone CR one. */
const lineEndWidth = (text: string, index: number): number =>
  text.charCodeAt(index) === CR && text.charCodeAt(index + 1) === LF ? 2 : 1

/** Receives each row read, with its number; a refusal stops the scan. */
type RowSink = (values: readonly string[], row: number) => Refusal | undefined

/** Read every row from `start`, handing each non-blank one to `sink` as it completes. */
const scanRows = (
  text: string,
  start: number,
  delimiter: number,
  sink: RowSink
): Refusal | undefined => {
  let index = start
  let row = 1
  for (;;) {
    const read = readRow(text, index, delimiter, row)
    if (!read.ok) return read
    const stop = read.blank ? undefined : sink(read.values, row)
    if (stop !== undefined) return stop
    if (read.end >= text.length) return undefined
    index = read.end + lineEndWidth(text, read.end)
    row += 1
  }
}

/** Why a header row is refused, naming the column, or `undefined`. */
const headerRefusal = (names: readonly string[]): Refusal | undefined => {
  const seen = new Set<string>()
  for (const [index, name] of names.entries()) {
    const column = String(index + 1)
    if (name === '') return refused(`column ${column} of the header is empty`)
    if (RESERVED_HEADER_NAMES.has(name)) {
      return refused(
        `column ${column} of the header is a reserved name (__proto__, constructor and prototype are refused)`
      )
    }
    if (seen.has(name)) return refused(`column ${column} of the header repeats an earlier name`)
    seen.add(name)
  }
  return undefined
}

/** A row keyed by the header, a short row padded with empty text. */
const rowObject = (header: readonly string[], values: readonly string[]): unknown =>
  Object.fromEntries(header.map((name, index) => [name, values[index] ?? '']))

/** A JSON list of items of these sizes, its brackets and commas included. */
const listBytes = (sizes: readonly number[]): number =>
  2 + sizes.reduce((sum, size) => sum + size, 0) + Math.max(0, sizes.length - 1)

/** The output's JSON text around its rows: `{"result":[],"count":,"columns":[…]}`. */
const outputFrameBytes = (columns: readonly string[]): number =>
  '{"result":[],"count":,"columns":}'.length + listBytes(columns.map(jsonStringBytes))

/**
 * The JSON text of one row: a list of its values without a header; keyed by
 * the header, every column written, an absent value as `""`.
 */
const rowBytes = (header: readonly string[], values: readonly string[]): number => {
  const sizes = values.map(jsonStringBytes)
  if (header.length === 0) return listBytes(sizes)
  // `{"name":"value",…}`: each key, its colon and its value; a comma between columns.
  const keys = header.reduce((sum, name) => sum + jsonStringBytes(name) + 1, 0)
  const padding = 2 * Math.max(0, header.length - values.length)
  const valueBytes = sizes.reduce((sum, size) => sum + size, 0)
  return 2 + keys + valueBytes + padding + header.length - 1
}

/** The refusal of the row that would take the output past the step output bound. */
const outputBoundRefusal = (row: number, bound: number): Refusal =>
  refused(
    `row ${String(row)} would take the output past ${String(bound)} bytes, more than one step may keep (${SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR})`
  )

/** Why a data row is refused before it is kept, or `undefined`. */
const dataRowRefusal = (
  options: CsvReadOptions,
  read: {
    readonly kept: number
    readonly header: readonly string[]
    readonly values: readonly string[]
    readonly row: number
  }
): Refusal | undefined => {
  const { kept, header, values, row } = read
  if (kept === options.maxRows) {
    return refused(`the text holds more than ${String(options.maxRows)} rows (maxRows)`)
  }
  return options.header && values.length > header.length
    ? refused(
        `row ${String(row)} has ${String(values.length)} values, more than the header's ${String(header.length)} columns`
      )
    : undefined
}

/** Read CSV text into rows, or say why it is refused (see the module header). */
export const parseCsvText = (text: string, options: CsvReadOptions): CsvResult<CsvTable> => {
  if (utf8LengthExceeds(text, options.maxBytes)) {
    return refused(`the text is larger than ${String(options.maxBytes)} bytes (maxBytes)`)
  }
  const kept: (readonly string[])[] = []
  let header: readonly string[] | undefined = options.header ? undefined : []
  let size = outputFrameBytes([])
  const sink: RowSink = (values, row) => {
    if (header === undefined) {
      header = values
      size = outputFrameBytes(values)
      return headerRefusal(values)
    }
    const refusal = dataRowRefusal(options, { kept: kept.length, header, values, row })
    if (refusal !== undefined) return refusal
    const next = size + rowBytes(header, values) + (kept.length === 0 ? 0 : 1)
    const bound = options.maxOutputBytes
    if (bound !== undefined && next + String(kept.length + 1).length > bound) {
      return outputBoundRefusal(row, bound)
    }
    size = next
    kept.push(values)
    return undefined
  }
  const stop = scanRows(
    text,
    text.charCodeAt(0) === BOM ? 1 : 0,
    options.delimiter.charCodeAt(0),
    sink
  )
  if (stop !== undefined) return stop
  const columns = header ?? []
  const rows = options.header ? kept.map((values) => rowObject(columns, values)) : kept
  return { ok: true, value: { result: rows, count: rows.length, columns } }
}

/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- end of the scan */

/** A whole number from 1 to `max`, the default when absent, or `undefined` when invalid. */
const boundOption = (value: unknown, fallback: number, max: number): number | undefined => {
  if (value === undefined) return fallback
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
    ? value
    : undefined
}

/**
 * The read options from the step's props, each checked here as well as by the
 * schema: a script's `context.actions` call reaches the step undecoded.
 */
export const csvReadOptions = (props: {
  readonly header: unknown
  readonly delimiter: unknown
  readonly maxBytes: unknown
  readonly maxRows: unknown
}): CsvResult<CsvReadOptions> => {
  const maxBytes = boundOption(props.maxBytes, DEFAULT_CSV_MAX_BYTES, MAX_CSV_MAX_BYTES)
  if (maxBytes === undefined) {
    return refused(`maxBytes is a whole number from 1 to ${String(MAX_CSV_MAX_BYTES)}`)
  }
  const maxRows = boundOption(props.maxRows, DEFAULT_CSV_MAX_ROWS, MAX_CSV_MAX_ROWS)
  if (maxRows === undefined) {
    return refused(`maxRows is a whole number from 1 to ${String(MAX_CSV_MAX_ROWS)}`)
  }
  const delimiter = props.delimiter ?? ','
  if (typeof delimiter !== 'string' || !CSV_DELIMITERS.includes(delimiter)) {
    return refused('delimiter is a comma, a semicolon, a tab or a bar')
  }
  const header = props.header ?? true
  if (typeof header !== 'boolean') return refused('header is true or false')
  return { ok: true, value: { header, delimiter, maxBytes, maxRows } }
}
