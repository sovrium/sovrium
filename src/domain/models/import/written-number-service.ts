/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The number a person wrote as text, whatever the country, or nothing when the
 * text is not a number or could be two.
 *
 * `1250.50`, `1 250,50`, `1,250.50` and `4 800 €` read one way only. `1,250`
 * does not: it is one and a quarter for a French reader and twelve hundred and
 * fifty for an English one. Alone it is refused, and kept as written elsewhere,
 * rather than stored a thousand times too small; among the other numbers of its
 * column it can be settled, which is why {@link readNumberText} says both what
 * a text shows of its column and what it could be.
 */

/** What stands before the decimals: `1.250,50`, or `1,250.50`. */
export type DecimalMark = 'decimal-comma' | 'decimal-point'

/** What one text can be. The numbers are plain text, so that no digit is lost. */
export type NumberText =
  | {
      readonly kind: 'one'
      readonly plain: string
      /** The decimal mark this text shows; absent when it has none, `1250` or `1 250`. */
      readonly shows?: DecimalMark
    }
  | {
      /** One mark with three digits after it: the decimals, or the thousands. */
      readonly kind: 'two'
      readonly mark: ',' | '.'
      readonly decimals: string
      readonly thousands: string
    }

/** A currency sign or code around the amount. */
const CURRENCY = /^(?:\p{Sc}|[A-Z]{3})\s*|\s*(?:\p{Sc}|[A-Z]{3})$/gu

/** Spaces of any width, and the Swiss apostrophe: they group digits and are never a decimal mark. */
const GROUPING = /(?<=\d)[\s\u00A0\u202F'’](?=\d{3}(?!\d))/g

const PLAIN = /^[+-]?\d+(?:\.\d+)?$/

/** Digits in threes under a comma, then decimals after a point or at least two groups: `1,250.50`. */
const COMMA_GROUPED = /^[+-]?\d{1,3}(?:(?:,\d{3}){2,}|(?:,\d{3})+\.\d+)$/

/** The same with the marks the other way round: `1.250,50`. */
const POINT_GROUPED = /^[+-]?\d{1,3}(?:(?:\.\d{3}){2,}|(?:\.\d{3})+,\d+)$/

/** One mark with three digits after it: `1,250` and `1.250` could each be two numbers. */
const AMBIGUOUS = /^[+-]?[1-9]\d{0,2}[.,]\d{3}$/

const DECIMAL_COMMA = /^[+-]?\d+,\d+$/

const without = (text: string, mark: string): string => text.split(mark).join('')

const oneNumber = (plain: string, shows?: DecimalMark): NumberText => ({
  kind: 'one',
  plain,
  ...(shows === undefined ? {} : { shows }),
})

const pointShownBy = (text: string): DecimalMark | undefined =>
  text.includes('.') ? 'decimal-point' : undefined

const spelled = (text: string): NumberText | undefined => {
  if (AMBIGUOUS.test(text)) {
    const mark = text.includes(',') ? ',' : '.'
    return {
      ...{ kind: 'two', mark },
      ...{ decimals: text.replace(mark, '.'), thousands: without(text, mark) },
    }
  }
  if (PLAIN.test(text)) return oneNumber(text, pointShownBy(text))
  if (DECIMAL_COMMA.test(text)) return oneNumber(text.replace(',', '.'), 'decimal-comma')
  if (COMMA_GROUPED.test(text)) return oneNumber(without(text, ','), 'decimal-point')
  return POINT_GROUPED.test(text)
    ? oneNumber(without(text, '.').replace(',', '.'), 'decimal-comma')
    : undefined
}

/** What a text can be, or `undefined` when it is no number. */
export const readNumberText = (text: string): NumberText | undefined => {
  const bare = text.trim().replace(CURRENCY, '').trim()
  const ungrouped = bare.replace(GROUPING, '')
  // Spaces already grouped the digits, so a mark left in the text is a decimal one.
  return ungrouped !== bare && /^[+-]?\d+[.,]\d{3}$/.test(ungrouped)
    ? oneNumber(
        ungrouped.replace(',', '.'),
        ungrouped.includes(',') ? 'decimal-comma' : 'decimal-point'
      )
    : spelled(ungrouped)
}

/** The number a text writes, or `undefined`. */
export const writtenNumber = (text: string): number | undefined => {
  const read = readNumberText(text)
  return read?.kind === 'one' ? Number(read.plain) : undefined
}
