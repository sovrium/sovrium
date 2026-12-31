/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Deterministic seed data for the performance-check shapes.
 *
 * A count measured over a seed that changes between runs is not a count, so
 * every row comes from one fixed-seed generator: the same shape seeds the
 * same rows on every machine, every run and both database engines. Nothing
 * here is copied from any real application: names are drawn from small
 * generic word lists.
 */

/** mulberry32: a 32-bit generator small enough to read, stable across runtimes. */
export const seededRandom = (seed: number): (() => number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** `0 … count-1`. */
export const range = (count: number): readonly number[] =>
  Array.from({ length: count }, (_, i) => i)

/** One pick from a list, driven by the generator. */
export const pick = <T>(random: () => number, values: readonly T[]): T => {
  const value = values[Math.floor(random() * values.length)]
  if (value === undefined) throw new Error('pick: empty list')
  return value
}

/** An integer in `[min, max]`. */
export const between = (random: () => number, min: number, max: number): number =>
  min + Math.floor(random() * (max - min + 1))

/** A date in 2026 as `YYYY-MM-DD`, spread over the year. */
export const dayOf2026 = (random: () => number): string => {
  const day = between(random, 0, 364)
  const date = new Date(Date.UTC(2026, 0, 1) + day * 86_400_000)
  return date.toISOString().slice(0, 10)
}

/** A SQL literal for a seeded value: numbers as is, everything else quoted. */
const literal = (value: string | number | boolean): string =>
  typeof value === 'number'
    ? String(value)
    : typeof value === 'boolean'
      ? value
        ? '1'
        : '0'
      : `'${value.replace(/'/g, "''")}'`

/** Rows per INSERT statement: well under every engine's statement limits. */
const ROWS_PER_STATEMENT = 200

/**
 * The INSERT statements seeding `table` with `rows`, chunked. Every row
 * carries the same columns, in `columns` order.
 */
export const insertStatements = (
  table: string,
  columns: readonly string[],
  rows: readonly (readonly (string | number | boolean)[])[]
): readonly string[] => {
  const statements: string[] = []
  for (let start = 0; start < rows.length; start += ROWS_PER_STATEMENT) {
    const chunk = rows.slice(start, start + ROWS_PER_STATEMENT)
    statements.push(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${chunk
        .map((row) => `(${row.map(literal).join(', ')})`)
        .join(', ')}`
    )
  }
  return statements
}

/** Generic words for synthetic names. */
export const WORDS = [
  'Amber',
  'Birch',
  'Cobalt',
  'Delta',
  'Ember',
  'Fjord',
  'Granite',
  'Harbor',
  'Indigo',
  'Juniper',
  'Kestrel',
  'Lumen',
  'Meadow',
  'Nimbus',
  'Orchid',
  'Pioneer',
  'Quartz',
  'Ridge',
  'Summit',
  'Tundra',
] as const

/** A two-word synthetic name, numbered so it is unique within its table. */
export const nameOf = (random: () => number, n: number): string =>
  `${pick(random, WORDS)} ${pick(random, WORDS)} ${n + 1}`
