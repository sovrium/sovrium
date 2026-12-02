/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an Excel workbook's number formats say about a column, for
 * `sovrium import`.
 *
 * A workbook stores a date as a day serial and a euro amount as a bare number;
 * only the cell's number format tells them apart. The reader turns a date
 * serial into an instant, so a column of plain days would infer `datetime`,
 * and an amount infers `decimal`. Read with its formats:
 *
 * - a column whose every formatted cell shows a day with no time of day is a
 *   `date`, its values the days themselves (year, month and day, with no time);
 * - a column whose every formatted cell shows a currency symbol (`€`, `$`,
 *   `£`) is a `currency` in that symbol's currency, its values the amounts.
 *
 * Any other column is left to inference from its values, as before. A
 * declared kind is still checked against the values before it is trusted.
 */

import type { RawCell } from './inferred-types-service'
import type { DeclaredColumn } from './tabular-adapter-service'

/** Built-in number formats showing a day and no time of day (ECMA-376 §18.8.30). */
const BUILTIN_DAY_FORMATS: ReadonlySet<string> = new Set([
  'builtin:14',
  'builtin:15',
  'builtin:16',
  'builtin:17',
])

/** A format code with its quoted literals, escapes and bracketed sections removed. */
const tokensOf = (code: string): string =>
  code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')

/** Whether a format shows a day and no time of day. */
export const isDayOnlyFormat = (code: string): boolean => {
  if (code.startsWith('builtin:')) return BUILTIN_DAY_FORMATS.has(code)
  const tokens = tokensOf(code)
  return /[yd]/i.test(tokens) && !/[hs]/i.test(tokens)
}

/** The currency symbol a format shows, when it shows one. */
export const currencySymbolOf = (code: string): string | undefined =>
  /[€$£]/.exec(code.replace(/\\(.)/g, '$1'))?.[0]

/** What one column's formats declare, or `undefined` when they declare nothing. */
export const declaredOfFormats = (codes: readonly string[]): DeclaredColumn | undefined => {
  if (codes.length === 0) return undefined
  if (codes.every(isDayOnlyFormat)) return { kind: 'date' }
  const symbols = new Set(codes.map(currencySymbolOf))
  const [symbol] = symbols
  return symbols.size === 1 && symbol !== undefined
    ? { kind: 'currency', options: { symbol } }
    : undefined
}

/** A cell as its declared column reads it: a day for a date, the symbol and amount for a currency. */
const cellFor = (declared: DeclaredColumn | undefined, cell: RawCell): RawCell => {
  if (declared?.kind === 'date' && typeof cell === 'string') return cell.slice(0, 10)
  const symbol = declared?.options?.['symbol']
  return declared?.kind === 'currency' && typeof cell === 'number' && typeof symbol === 'string'
    ? `${symbol}${String(cell)}`
    : cell
}

/**
 * The grid read through its columns' formats, and what each column declares, by
 * column index: the shape `adaptTabularGrid` takes as its layout's `declared`.
 */
export const withXlsxFormats = (
  grid: readonly (readonly RawCell[])[],
  formats: ReadonlyMap<number, readonly string[]>
): {
  readonly grid: readonly (readonly RawCell[])[]
  readonly declared: readonly (DeclaredColumn | undefined)[]
} => {
  const width = Math.max(0, ...grid.map((row) => row.length))
  const declared = Array.from({ length: width }, (_unused, column) =>
    declaredOfFormats(formats.get(column) ?? [])
  )
  const [header = [], ...body] = grid
  return {
    grid: [
      header,
      ...body.map((row) => row.map((cell, column) => cellFor(declared[column], cell))),
    ],
    declared,
  }
}
