/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two block shapes a line of guidance may take beside its inline
 * markdown — a bulleted and a numbered list — and the `++underline++` span,
 * read by line, with no nesting.
 *
 * A line starting `- ` or `* ` is a bulleted item, a line starting with a
 * number and `. ` a numbered one; consecutive items of one kind form one list,
 * and a blank line, a line of the other kind or a plain line ends it.
 * Indentation is ignored, so nothing nests. A backslash before the marker
 * (`\-`, `\*`, `1\.`) keeps the line a plain one, and the inline renderer then
 * prints the character as markdown's backslash escape does.
 *
 * Pure, and linear in the length of the text: the lists are read in one pass
 * over the lines with anchored patterns; the underline spans from the places a
 * span may close, found once per text ({@link underlineMarksOf}), each opener
 * then finding its close by a binary search rather than a scan of its line.
 */

/** A run of plain lines, or one list. */
export type TextBlock =
  | { readonly kind: 'text'; readonly source: string }
  | { readonly kind: 'bullets'; readonly items: readonly string[] }
  | { readonly kind: 'numbers'; readonly start: number; readonly items: readonly string[] }

type LineKind = 'text' | 'bullets' | 'numbers' | 'blank'

const BULLET = /^[ \t]*[-*] (.*)$/
const NUMBER = /^[ \t]*(\d{1,9})\. (.*)$/

const kindOf = (line: string): LineKind => {
  if (line.trim() === '') return 'blank'
  if (BULLET.test(line)) return 'bullets'
  return NUMBER.test(line) ? 'numbers' : 'text'
}

/** The words of an item, its marker dropped. */
const itemOf = (line: string): string => BULLET.exec(line)?.[1] ?? NUMBER.exec(line)?.[2] ?? line

/** The number a numbered item starts with. */
const numberOf = (line: string): number => Number(NUMBER.exec(line)?.[1] ?? '1')

/** One block from the lines `start` to `end` (inclusive), all of one kind. */
const blockOf = (
  lines: readonly string[],
  kind: LineKind,
  start: number,
  end: number
): TextBlock => {
  const run = lines.slice(start, end + 1)
  if (kind === 'bullets') return { kind, items: run.map(itemOf) }
  if (kind === 'numbers') return { kind, start: numberOf(run[0] ?? ''), items: run.map(itemOf) }
  return { kind: 'text', source: run.join('\n') }
}

/** Whether `text` holds a line a list would draw: a bulleted or a numbered item. */
export const holdsListLine = (text: string): boolean =>
  text.split('\n').some((line) => {
    const kind = kindOf(line)
    return kind === 'bullets' || kind === 'numbers'
  })

/**
 * The blocks of `source`, in order. A text with no list line is ONE text block
 * holding the source unchanged, so a caller can render it exactly as before.
 */
export const splitTextBlocks = (source: string): readonly TextBlock[] => {
  const lines = source.split('\n')
  const kinds = lines.map(kindOf)
  if (!kinds.some((kind) => kind === 'bullets' || kind === 'numbers')) {
    return [{ kind: 'text', source }]
  }
  const starts = kinds.flatMap((kind, index) =>
    kind !== 'blank' && (index === 0 || kinds[index - 1] !== kind) ? [index] : []
  )
  const ends = kinds.flatMap((kind, index) =>
    kind !== 'blank' && (index === kinds.length - 1 || kinds[index + 1] !== kind) ? [index] : []
  )
  return starts.map((start, index) =>
    blockOf(lines, kinds[start] ?? 'text', start, ends[index] ?? start)
  )
}

/** Where an `++underline++` span sits: its words between `inner` and `close`, the span ends at `end`. */
export interface UnderlineSpan {
  readonly inner: number
  readonly close: number
  readonly end: number
}

/** Where a text's underline spans may close, and where its lines end, each in order. */
export interface UnderlineMarks {
  /** Every index of a `++` following a character that is neither a space nor a backslash. */
  readonly closes: readonly number[]
  /** Every index of a line break (a character `.` does not match). */
  readonly breaks: readonly number[]
}

/** The index of a match, for reading every match of a global pattern in order. */
const indexOfMatch = (match: Readonly<RegExpExecArray>): number => match.index

/** The marks of `src`, read once: a caller reading several spans of one text passes them. */
export const underlineMarksOf = (src: string): UnderlineMarks => ({
  closes: Array.from(src.matchAll(/(?<=[^\s\\])(?=\+\+)/g), indexOfMatch),
  breaks: Array.from(src.matchAll(/[\n\r\u2028\u2029]/g), indexOfMatch),
})

/** The first entry of the sorted `list` at or after `from`, or nothing. */
const firstFrom = (
  list: readonly number[],
  from: number,
  low = 0,
  high = list.length
): number | undefined => {
  if (low >= high) return list[low]
  const middle = (low + high) >>> 1
  return (list[middle] ?? Infinity) < from
    ? firstFrom(list, from, middle + 1, high)
    : firstFrom(list, from, low, middle)
}

/**
 * The underline span opening at `pos`, or nothing. It opens on `++` not glued
 * to a letter or a digit (so `C++` is never an opener) and followed by a
 * character that is neither a space nor a `+`; it closes on the first `++` of
 * the same line after its first word character that follows a character that
 * is neither a space nor a backslash. An unclosed `++` is no span.
 */
export const underlineAt = (
  src: string,
  pos: number,
  marks: UnderlineMarks = underlineMarksOf(src)
): UnderlineSpan | undefined => {
  if (!src.startsWith('++', pos) || !/^[^\s+]$/.test(src.charAt(pos + 2))) return undefined
  if (pos > 0 && /[\p{L}\p{N}]/u.test(src.charAt(pos - 1))) return undefined
  const close = firstFrom(marks.closes, pos + 3)
  const lineEnd = firstFrom(marks.breaks, pos) ?? src.length
  if (close === undefined || close + 2 > lineEnd) return undefined
  return { inner: pos + 2, close, end: close + 2 }
}

/** `text` with each `++underline++` span reduced to its words, read as {@link underlineAt} reads them. */
export const stripUnderline = (text: string): string => {
  const marks = underlineMarksOf(text)
  const openers = Array.from(text.matchAll(/(?<![\p{L}\p{N}])\+\+(?=[^\s+])/gu), indexOfMatch)
  const stripped = openers.reduce(
    (acc, pos) => {
      if (pos < acc.cursor) return acc
      const span = underlineAt(text, pos, marks)
      if (span === undefined) return acc
      const words = text.slice(acc.cursor, pos) + text.slice(span.inner, span.close)
      return { cursor: span.end, text: acc.text + words }
    },
    { cursor: 0, text: '' }
  )
  return stripped.text + text.slice(stripped.cursor)
}

/**
 * A form text as one plain line per block, for a page's meta description:
 * underline markers dropped, each list's items joined by a space. Inline
 * markers (`**`, links) are left for `markdownToText`.
 */
export const textBlocksToPlain = (source: string): string =>
  splitTextBlocks(stripUnderline(source))
    .map((block) => (block.kind === 'text' ? block.source : block.items.join(' ')))
    .join('\n')
