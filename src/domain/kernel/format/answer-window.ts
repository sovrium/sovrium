/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One answer a model reads holds at most {@link ANSWER_CEILING_BYTES}, and an
 * answer that is not whole says so.
 *
 * The ceiling is counted in UTF-8 over compact JSON (no indentation: spaces
 * are bytes a small model pays for). An answer over it is never cut silently:
 * a list or a file is answered in WINDOWS, each carrying `partial` with the
 * `total`, the complete arguments of the `next` part when there is one, and one
 * sentence saying `how` to get the rest. Following `next` to the end gives
 * every item once, in order; the parts of a file put together are its exact
 * bytes, each part ending at a line end when one lies inside it and never
 * inside a character.
 *
 * Pure: the callers build their payloads, this only measures and chooses.
 */

/** The most bytes one answer may hold. Engine behaviour: no setting raises it. */
export const ANSWER_CEILING_BYTES = 4096

/** What a part of an answer that is not whole says about the rest. */
export interface PartialNote {
  /** How many items there are in all, or a file's bytes. */
  readonly total: number
  /** The complete arguments for the following part; absent on the last. */
  readonly next?: Readonly<Record<string, unknown>>
  /** One sentence: how to get the rest, or ask for less. */
  readonly how: string
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** The bytes `text` takes in UTF-8. */
export const utf8Bytes = (text: string): number => encoder.encode(text).length

/** The compact JSON of `value`: what reaches the model. */
export const compactJson = (value: unknown): string => JSON.stringify(value) ?? 'null'

/** Whether `value`, spelled as compact JSON, fits `ceiling`. */
export const fitsWithin = (value: unknown, ceiling: number = ANSWER_CEILING_BYTES): boolean =>
  utf8Bytes(compactJson(value)) <= ceiling

/** The member of a record whose JSON is the largest, if any. */
const largestMember = (record: Readonly<Record<string, unknown>>): string | undefined =>
  Object.keys(record).reduce<{ readonly key?: string; readonly bytes: number }>(
    (best, key) => {
      const bytes = utf8Bytes(compactJson(record[key]))
      return bytes > best.bytes ? { key, bytes } : best
    },
    { bytes: -1 }
  ).key

/** One step smaller: the longest text halved, the longest list halved. */
const cutLargest = (value: unknown): unknown => {
  if (typeof value === 'string')
    return `${[...value].slice(0, Math.floor([...value].length / 2)).join('')}…`
  if (Array.isArray(value)) {
    const items = value as ReadonlyArray<unknown>
    return items.length > 1 ? items.slice(0, Math.ceil(items.length / 2)) : items.map(cutLargest)
  }
  if (typeof value !== 'object' || value === null) return value
  const record = value as Readonly<Record<string, unknown>>
  const key = largestMember(record)
  return key === undefined ? record : { ...record, [key]: cutLargest(record[key]) }
}

/**
 * `value` shortened until it fits `ceiling`: its longest text or list halved,
 * again and again. For ONE item that alone would not fit a part, so a window
 * always moves forward; an item that fits is returned as it is.
 */
export const shrinkToFit = (value: unknown, ceiling: number, attempts = 64): unknown =>
  attempts <= 0 || fitsWithin(value, ceiling)
    ? value
    : shrinkToFit(cutLargest(value), ceiling, attempts - 1)

/** What {@link windowList} needs to build one part. */
export interface ListWindowOptions<T> {
  readonly items: ReadonlyArray<T>
  /** The first item of this part; `0` for the first call. */
  readonly offset: number
  /** The payload for these items, with the note when the answer is not whole. */
  readonly build: (items: ReadonlyArray<T>, partial: PartialNote | undefined) => unknown
  /** The arguments that ask for the part starting at `offset`; omit for no `next`. */
  readonly nextArgs?: (offset: number) => Readonly<Record<string, unknown>>
  readonly how: string
  readonly ceiling?: number
}

const noteFor = <T>(options: ListWindowOptions<T>, end: number): PartialNote => {
  const { nextArgs } = options
  return {
    total: options.items.length,
    ...(nextArgs !== undefined && end < options.items.length ? { next: nextArgs(end) } : {}),
    how: options.how,
  }
}

/** How many items from `start` fit one part, `0` when not even one does. */
const countThatFit = <T>(options: ListWindowOptions<T>, start: number, ceiling: number): number => {
  const fitsCount = (count: number): boolean =>
    fitsWithin(
      options.build(options.items.slice(start, start + count), noteFor(options, start + count)),
      ceiling
    )
  const remaining = options.items.length - start
  // The largest count that fits, by bisection: a longer slice never spells shorter.
  const search = (low: number, high: number): number => {
    if (low >= high) return low
    const middle = Math.ceil((low + high) / 2)
    return fitsCount(middle) ? search(middle, high) : search(low, middle - 1)
  }
  return search(0, remaining)
}

/**
 * The part of a list starting at `offset`: the whole answer with no `partial`
 * when everything fits in one; otherwise as many items as fit, with `partial`.
 * An item that alone would not fit is shortened ({@link shrinkToFit}).
 */
export const windowList = <T>(options: ListWindowOptions<T>): unknown => {
  const ceiling = options.ceiling ?? ANSWER_CEILING_BYTES
  const whole = options.build(options.items, undefined)
  if (options.offset <= 0 && fitsWithin(whole, ceiling)) return whole
  const start = Math.min(Math.max(0, Math.trunc(options.offset)), options.items.length)
  if (start >= options.items.length) return options.build([], noteFor(options, start))
  const count = countThatFit(options, start, ceiling)
  if (count > 0)
    return options.build(options.items.slice(start, start + count), noteFor(options, start + count))
  const room = ceiling - utf8Bytes(compactJson(options.build([], noteFor(options, start + 1))))
  return options.build(
    [shrinkToFit(options.items[start], Math.max(room - 2, 0)) as T],
    noteFor(options, start + 1)
  )
}

/** What {@link windowFile} needs to answer one part of a file. */
export interface FileWindowOptions {
  readonly path: string
  readonly content: string
  readonly sha256: string
  /** The first byte of this part; `0` for the first call. */
  readonly offset: number
  readonly how: string
  readonly ceiling?: number
}

/** The first byte at or before `index` that starts a character. */
const characterStart = (bytes: Uint8Array, index: number): number =>
  // A continuation byte is 10xxxxxx: step back over it.
  index > 0 && index < bytes.length && ((bytes[index] ?? 0) & 0xc0) === 0x80
    ? characterStart(bytes, index - 1)
    : index

/** The first byte at or after `index` that starts a character (or the end). */
const nextCharacter = (bytes: Uint8Array, index: number): number =>
  index < bytes.length && ((bytes[index] ?? 0) & 0xc0) === 0x80
    ? nextCharacter(bytes, index + 1)
    : Math.min(index, bytes.length)

/**
 * One part of a file: the whole file with no `partial` when it fits; otherwise
 * the bytes from `offset` that fit, ending at the last line end inside them
 * (or at a character's start when the line is longer than a part), with
 * `partial.total` the file's bytes and `partial.next` the `path` and `offset`
 * of the following part. Every part keeps the whole file's `sha256`.
 */
export const windowFile = (options: FileWindowOptions): unknown => {
  const ceiling = options.ceiling ?? ANSWER_CEILING_BYTES
  const { path, sha256, how } = options
  const whole = { path, content: options.content, sha256 }
  if (options.offset <= 0 && fitsWithin(whole, ceiling)) return whole
  const bytes = encoder.encode(options.content)
  const total = bytes.length
  const start = characterStart(bytes, Math.min(Math.max(0, Math.trunc(options.offset)), total))
  const part = (end: number): unknown => ({
    path,
    content: decoder.decode(bytes.subarray(start, end)),
    sha256,
    partial: { total, ...(end < total ? { next: { path, offset: end } } : {}), how },
  })
  const search = (low: number, high: number): number => {
    if (low >= high) return low
    const middle = characterStart(bytes, Math.ceil((low + high) / 2))
    if (middle <= low) return low
    return fitsWithin(part(middle), ceiling) ? search(middle, high) : search(low, middle - 1)
  }
  const fitting = fitsWithin(part(total), ceiling) ? total : search(start, total)
  const lineEnd = fitting < total ? bytes.lastIndexOf(10, fitting - 1) : -1
  if (lineEnd >= start) return part(lineEnd + 1)
  return part(fitting > start ? fitting : nextCharacter(bytes, start + 1))
}

/** A run of a file's bytes, `start` included and `end` excluded. */
export interface ByteRange {
  readonly start: number
  readonly end: number
}

/** What a part answered by {@link windowFile} says of where it ends. */
interface FilePartShape {
  readonly partial?: { readonly total: number; readonly next?: { readonly offset: number } }
}

/**
 * Where the part {@link windowFile} answers for `offset` ends: the following
 * part's offset, the file's bytes on the last part, `undefined` for a file
 * answered whole (it has no parts).
 */
export const filePartEnd = (part: unknown): number | undefined => {
  const note = (part as FilePartShape).partial
  return note === undefined ? undefined : (note.next?.offset ?? note.total)
}

/**
 * The parts {@link windowFile} answers for a file when `next` is followed from
 * the start, first to last; empty when the file is answered whole.
 */
export const filePartRanges = (
  options: Omit<FileWindowOptions, 'offset'>
): ReadonlyArray<ByteRange> => {
  const follow = (start: number, parts: ReadonlyArray<ByteRange>): ReadonlyArray<ByteRange> => {
    const end = filePartEnd(windowFile({ ...options, offset: start }))
    // A part that does not move forward would never end: stop there.
    if (end === undefined || end <= start) return parts
    const ranges = [...parts, { start, end }]
    return end >= utf8Bytes(options.content) ? ranges : follow(end, ranges)
  }
  return follow(0, [])
}

/** The ranges merged where they touch or overlap, in order. */
const mergeRanges = (ranges: ReadonlyArray<ByteRange>): ReadonlyArray<ByteRange> =>
  [...ranges]
    .toSorted((left, right) => left.start - right.start)
    .reduce<ReadonlyArray<ByteRange>>((merged, range) => {
      const last = merged.at(-1)
      return last !== undefined && range.start <= last.end
        ? [...merged.slice(0, -1), { start: last.start, end: Math.max(last.end, range.end) }]
        : [...merged, range]
    }, [])

/** The `parts` whose bytes no `served` range covers, in order. */
export const partsNotServed = (
  parts: ReadonlyArray<ByteRange>,
  served: ReadonlyArray<ByteRange>
): ReadonlyArray<ByteRange> => {
  const covered = mergeRanges(served)
  return parts.filter(
    (part) => !covered.some((range) => range.start <= part.start && part.end <= range.end)
  )
}
