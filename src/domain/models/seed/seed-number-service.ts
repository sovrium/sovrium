/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The numbers of a load whose records carry an `autonumber` value on some rows
 * and none on others: a row keeps the number written for it, and one without
 * takes the next after the highest, in file order. The highest is counted over
 * the numbers the table holds and those the added rows carry, so the place of a
 * row in its file does not matter, and a gap is left as it is.
 */

type Row = Readonly<Record<string, unknown>>

/** Whether an autonumber value is no number at all: missing, `null`, or a text left blank. */
export const isMissingNumber = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

/** `row` without those of `fields` it leaves empty: the database refuses, or stores, an empty text. */
export const withoutMissingNumbers = (row: Row, fields: readonly string[]): Row =>
  Object.fromEntries(
    Object.entries(row).filter(([name, value]) => !fields.includes(name) || !isMissingNumber(value))
  )

/** Those of `fields` some rows carry a number for and others do not. */
export const partlyNumberedFields = (
  rows: readonly Row[],
  fields: readonly string[]
): readonly string[] =>
  fields.filter(
    (field) =>
      rows.some((row) => isMissingNumber(row[field])) &&
      rows.some((row) => !isMissingNumber(row[field]))
  )

/** The whole number a value spells, or 0: any other value is the database's to refuse. */
const wholeNumberOf = (value: unknown): number => {
  const spelled = typeof value === 'string' && /^\s*[+-]?\d+\s*$/.test(value)
  const number = spelled ? Number(value) : value
  return typeof number === 'number' && Number.isInteger(number) ? number : 0
}

/** `rows`, in the same order, each one without a number in `field` given the next after the highest. */
export const numberMissingRows = (
  rows: readonly Row[],
  field: string,
  highestHeld: number
): readonly Row[] => {
  const highest = rows.reduce((max, row) => Math.max(max, wholeNumberOf(row[field])), highestHeld)
  const missing = rows.flatMap((row, at) => (isMissingNumber(row[field]) ? [at] : []))
  const numbers = new Map(missing.map((at, order) => [at, highest + 1 + order]))
  return rows.map((row, at) => (numbers.has(at) ? { ...row, [field]: numbers.get(at) } : row))
}
