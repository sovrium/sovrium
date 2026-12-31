/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A value as the data-protection detectors read it, however it was written,
 * and the way back from what they read to the characters as written.
 *
 * The detectors scan a NORMALISED text, so a number written one way or
 * another reads the same:
 *
 *   - Unicode compatibility folding (NFKC): fullwidth digits, letters and `@`
 *     become their plain forms;
 *   - every decimal digit of any script (Arabic-Indic, Devanagari…) reads as
 *     its digit;
 *   - zero-width characters and the soft hyphen are removed;
 *   - every space character (no-break space included) reads as a space, and a
 *     run of them as ONE space;
 *   - rich text reads as the text a reader sees and the values of its
 *     attributes (a link's address, a title, an alternative text): tags
 *     removed, a block boundary and each attribute value's bounds read as a
 *     space, entities decoded, a whole entity being one character as written.
 *
 * Every character of the normalised text remembers the character of the
 * original it came from, so a span the detectors find maps back to the
 * characters as written (a mask lands on them, a surrogate pair counted as
 * one character). One pass over the value, each character visited a bounded
 * number of times: linear in its length.
 */

/** One character of the original and what it reads as (`''` when removed). */
interface Piece {
  /** Its UTF-16 offset in the original. */
  readonly at: number
  /** Its length in UTF-16 units (2 for a surrogate pair). */
  readonly length: number
  /** What it reads as. */
  readonly reads: string
}

/** A value as the detectors read it. */
export interface ScannedText {
  /** The normalised text the detectors scan. */
  readonly text: string
  /** For a UTF-16 unit of {@link ScannedText.text}, the original character it came from. */
  readonly origin: (position: number) => Piece
}

/** A span `[start, end)` of a text, in UTF-16 units. */
export interface TextSpan {
  readonly start: number
  readonly end: number
}

const REMOVED: ReadonlySet<number> = new Set([0x00_ad, 0x20_0b, 0x20_0c, 0x20_0d, 0x20_60, 0xfe_ff])
const SPACE = /^\s$/u
const DECIMAL_DIGIT = /^\p{Nd}$/u
const ALNUM = /^[\p{L}\p{N}]$/u

/** Whether `char` is a letter or a digit of any script. */
export const isLetterOrDigit = (char: string | undefined): boolean =>
  char !== undefined && ALNUM.test(char)

const isDecimalDigitAt = (codePoint: number): boolean =>
  codePoint > 0 && DECIMAL_DIGIT.test(String.fromCodePoint(codePoint))

/**
 * The ASCII digit of a decimal digit of any script. Every script lays its
 * digits out as ten consecutive code points from zero, so the digit is the
 * count of digits right before it, modulo ten (a bounded look back).
 */
const digitsBefore = (codePoint: number, count = 0): number =>
  count < 60 && isDecimalDigitAt(codePoint - count - 1) ? digitsBefore(codePoint, count + 1) : count

const asciiDigitOf = (char: string): string =>
  String(digitsBefore(char.codePointAt(0) as number) % 10)

/** What one character of a plain text reads as. */
const readsAs = (char: string): string => {
  const codePoint = char.codePointAt(0) as number
  if (codePoint > 0x20 && codePoint < 0x7f) return char
  if (REMOVED.has(codePoint)) return ''
  if (SPACE.test(char)) return ' '
  if (codePoint < 0x80) return char
  return [...char.normalize('NFKC')]
    .map((folded) =>
      folded.charCodeAt(0) >= 0x80 && DECIMAL_DIGIT.test(folded) ? asciiDigitOf(folded) : folded
    )
    .join('')
}

/** The block-level tags whose boundary reads as a space. */
const BLOCK_TAG =
  /^<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b/i

/** A tag, bounded by the next `<` so a text of `<` alone is still read in linear time. */
const TAG = /<[^<>]*>/g

/** An entity: named, decimal or hexadecimal, bounded in length. */
const ENTITY = /&(?:#(\d{1,7})|#[xX]([\dA-Fa-f]{1,6})|([A-Za-z]{2,8}));/g

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  shy: '',
  zwsp: '',
}

const decodedEntity = (match: Readonly<RegExpMatchArray>): string | undefined => {
  const [, decimal, hex, named] = match
  const codePoint =
    decimal === undefined ? (hex === undefined ? undefined : parseInt(hex, 16)) : Number(decimal)
  if (codePoint !== undefined) {
    return codePoint > 0 && codePoint <= 0x10_ff_ff ? String.fromCodePoint(codePoint) : undefined
  }
  return NAMED_ENTITIES[(named ?? '').toLowerCase()]
}

/** A quoted attribute value inside a tag, bounded by the tag itself. */
const ATTRIBUTE_VALUE = /=\s*(?:"([^"]*)"|'([^']*)')/g

/**
 * What the characters of a tag read as, by offset: nothing, but the first
 * character of a block tag (a space) and every attribute value, which reads as
 * text between two spaces (a link's address, a title, an image's alternative
 * text are text a detector reads).
 */
const tagReadings = (
  match: Readonly<RegExpMatchArray>
): ReadonlyArray<readonly [number, string]> => {
  const tag = match[0]
  const start = match.index as number
  const values = new Map(
    [...tag.matchAll(ATTRIBUTE_VALUE)].flatMap((attribute) => {
      const value = attribute[1] ?? attribute[2] ?? ''
      // The value ends right before the closing quote, the last character of the match.
      const first = (attribute.index as number) + attribute[0].length - value.length - 1
      return [
        [first - 1, ' '] as const,
        ...Array.from(value, (char, i) => [first + i, readsAs(char)] as const),
        [first + value.length, ' '] as const,
      ]
    })
  )
  return Array.from(tag, (_, i) => {
    const reads = values.get(i) ?? (i === 0 && BLOCK_TAG.test(tag) ? ' ' : '')
    return [start + i, reads] as const
  })
}

/** How a rich text's markup reads: the tags by offset, and each entity as one piece. */
interface MarkupReadings {
  /** What a character of a tag reads as, by offset. */
  readonly tags: ReadonlyMap<number, string>
  /** Each decoded entity, by the offset it starts at: its length and what it reads as. */
  readonly entities: ReadonlyMap<number, { readonly length: number; readonly reads: string }>
}

/**
 * What a rich text's markup reads as: a tag as nothing (a block tag as a
 * space, an attribute value as text), an entity as the character it encodes,
 * the whole entity being ONE character of the original, so a mask hides it whole.
 */
const markupReadings = (text: string): MarkupReadings => ({
  tags: new Map([...text.matchAll(TAG)].flatMap(tagReadings)),
  entities: new Map(
    [...text.matchAll(ENTITY)].flatMap((match) => {
      const decoded = decodedEntity(match)
      return decoded === undefined
        ? []
        : [[match.index, { length: match[0].length, reads: readsAs(decoded) }] as const]
    })
  ),
})

/** The offsets inside an entity after its first character: part of its one piece. */
const entityTails = (markup: MarkupReadings | undefined): ReadonlySet<number> =>
  new Set(
    [...(markup?.entities ?? [])].flatMap(([at, entity]) =>
      Array.from({ length: entity.length - 1 }, (_, i) => at + 1 + i)
    )
  )

/** The pieces of a run of spaces after its first: they read as nothing. */
const collapsedSpaces = (pieces: readonly Piece[]): ReadonlySet<number> => {
  const kinds = pieces
    .map((piece) => {
      if (piece.reads === '') return 'r'
      return piece.reads === ' ' ? 's' : 'o'
    })
    .join('')
  return new Set(
    [...kinds.matchAll(/s[rs]*/g)].flatMap((run) =>
      Array.from(run[0], (kind, i) => ({ kind, at: run.index + i }))
        .filter(({ kind }, i) => i > 0 && kind === 's')
        .map(({ at }) => at)
    )
  )
}

/** Printable ASCII words joined by single spaces: a text the normalisation leaves as it is. */
const ALREADY_PLAIN = /^[\x21-\x7e]*(?: [\x21-\x7e]+)*$/

/** `text` as the detectors read it; `richText` reads markup as a reader sees it. */
export const scannedText = (text: string, richText = false): ScannedText => {
  if (!richText && ALREADY_PLAIN.test(text)) {
    return {
      text,
      origin: (position) => ({ at: position, length: 1, reads: text[position] ?? '' }),
    }
  }
  const markup = richText ? markupReadings(text) : undefined
  const tails = entityTails(markup)
  const raw = [...text.matchAll(/[\s\S]/gu)]
    .filter((match) => !tails.has(match.index))
    .map((match): Piece => {
      const entity = markup?.entities.get(match.index)
      return entity === undefined
        ? {
            at: match.index,
            length: match[0].length,
            reads: markup?.tags.get(match.index) ?? readsAs(match[0]),
          }
        : { at: match.index, ...entity }
    })
  const collapsed = collapsedSpaces(raw)
  const pieces = raw.map((piece, i) => (collapsed.has(i) ? { ...piece, reads: '' } : piece))
  const origin = pieces.flatMap((piece) => Array.from({ length: piece.reads.length }, () => piece))
  return {
    text: pieces.map((piece) => piece.reads).join(''),
    origin: (position) => origin[position] as Piece,
  }
}

/** A span of the scanned text, as the span of the original it was read from. */
export const originalSpan = (scanned: ScannedText, span: TextSpan): TextSpan => {
  const first = scanned.origin(span.start)
  const last = scanned.origin(span.end - 1)
  return { start: first.at, end: last.at + last.length }
}

/**
 * The original characters a mask hides for a span of the scanned text: each
 * letter and digit it read, but the last four, as the span each was written
 * in (a character reference is one, whatever its length).
 */
export const hiddenOriginals = (scanned: ScannedText, span: TextSpan): readonly TextSpan[] => {
  const read = Array.from({ length: span.end - span.start }, (_, i) => span.start + i)
    .filter((position) => isLetterOrDigit(scanned.text[position]))
    .map((position) => scanned.origin(position))
  const distinct = [...new Map(read.map((piece) => [piece.at, piece] as const)).values()]
  return distinct
    .slice(0, Math.max(0, distinct.length - 4))
    .map((piece) => ({ start: piece.at, end: piece.at + piece.length }))
}

/** `text` with each of `spans` replaced by `mask`, once per span; the spans do not overlap. */
export const replaceSpansWith = (
  text: string,
  spans: readonly TextSpan[],
  mask: string
): string => {
  if (spans.length === 0) return text
  const ends = new Map(spans.map((span) => [span.start, span.end] as const))
  return [...text.matchAll(/[\s\S]/gu)].reduce(
    (state, match) => {
      if (match.index < state.skipUntil) return state
      const end = ends.get(match.index)
      return end === undefined
        ? { out: state.out + match[0], skipUntil: state.skipUntil }
        : { out: state.out + mask, skipUntil: end }
    },
    { out: '', skipUntil: 0 }
  ).out
}

/** `text` with each character starting at one of `offsets` replaced by `mask`. */
export const replaceCharactersAt = (
  text: string,
  offsets: ReadonlySet<number>,
  mask: string
): string =>
  offsets.size === 0
    ? text
    : [...text.matchAll(/[\s\S]/gu)]
        .map((match) => (offsets.has(match.index) ? mask : match[0]))
        .join('')
