/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Quoted product copy inside a sentence of prose.
 *
 * An acceptance criterion states what the product SHOWS, and quotes it:
 * `THEN the page says "Your session ended, sign in to continue."`, a tab titled
 * `« <app> Records »`. The quoted words are the product's own string, held
 * byte-equal to the source that renders it, so a prose rule (Spaced Em Dash
 * Drift's criterion corpus) must not judge them: the dash in a quote is judged
 * where the string is defined, or changed there as a product decision.
 *
 * {@link maskQuotedCopy} blanks every balanced quote pair, delimiters included,
 * with a non-whitespace filler that keeps each character's index. The pairing is
 * structural, never a list of known strings:
 *
 *   - `"…"`, `“…”` and `« … »` pair with the next closing mark of their kind.
 *   - `'…'` and `‘…’` pair only at word boundaries: the opening mark has no
 *     letter or digit before it, the closing one none after it, so the
 *     apostrophe in "operator's" or "don't" never opens or closes a quote.
 *   - A straight or curly opening mark must be followed by a non-space, and its
 *     closing mark preceded by one (a quote hugs its words). Guillemets are
 *     typeset with inner spaces in French, so they carry no such rule.
 *   - A mark with no partner masks nothing: an unclosed quote never swallows
 *     the rest of the sentence.
 *
 * Code regions are not this module's: mask them first (`maskCode` in
 * `check-spaced-em-dash.ts`), so a quote inside a code span cannot pair with
 * one outside it.
 */

/** Non-whitespace filler, the same one the code mask uses. */
const FILL = '\u0001'

const WORD = /[\p{L}\p{N}]/u
const SPACE = /\s/u

const isWord = (char: string | undefined): boolean => char !== undefined && WORD.test(char)
const isSpace = (char: string | undefined): boolean => char === undefined || SPACE.test(char)

interface QuoteKind {
  readonly open: string
  readonly close: string
  /** The marks must hug the quoted words (no space inside the pair). */
  readonly tight: boolean
  /** The marks double as an apostrophe, so they pair only at word boundaries. */
  readonly wordBoundary: boolean
}

const QUOTE_KINDS: readonly QuoteKind[] = [
  { open: '"', close: '"', tight: true, wordBoundary: false },
  { open: '“', close: '”', tight: true, wordBoundary: false },
  { open: '«', close: '»', tight: false, wordBoundary: false },
  { open: "'", close: "'", tight: true, wordBoundary: true },
  { open: '‘', close: '’', tight: true, wordBoundary: true },
]

const opensAt = (text: string, index: number, kind: QuoteKind): boolean =>
  text[index] === kind.open &&
  (!kind.tight || !isSpace(text[index + 1])) &&
  (!kind.wordBoundary || !isWord(text[index - 1]))

const closesAt = (text: string, index: number, kind: QuoteKind): boolean =>
  text[index] === kind.close &&
  (!kind.tight || !isSpace(text[index - 1])) &&
  (!kind.wordBoundary || !isWord(text[index + 1]))

/** The index of the mark closing a quote opened at `start`, or -1. */
const closingIndex = (text: string, start: number, kind: QuoteKind): number => {
  for (let index = start + 1; index < text.length; index += 1) {
    if (closesAt(text, index, kind)) return index
  }
  return -1
}

/** The last index of a quote opening at `index`, or -1 when none does. */
const quoteEndAt = (text: string, index: number): number => {
  for (const kind of QUOTE_KINDS) {
    if (opensAt(text, index, kind)) {
      const end = closingIndex(text, index, kind)
      if (end !== -1) return end
    }
  }
  return -1
}

/**
 * Blank every quoted stretch of `text`, delimiters included, keeping its
 * length (UTF-16 units, so indices into the result are indices into the
 * input). Pairs are taken left to right, so the prose BETWEEN two quotes stays
 * visible: in `"A" \u2014 "B"` the dash is prose.
 */
export const maskQuotedCopy = (text: string): string => {
  let out = ''
  let index = 0
  while (index < text.length) {
    const end = quoteEndAt(text, index)
    if (end === -1) {
      out += text[index] ?? ''
      index += 1
    } else {
      out += FILL.repeat(end - index + 1)
      index = end + 1
    }
  }
  return out
}
