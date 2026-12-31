/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a stored text reads as a whole number, a number or a yes/no, as
 * PostgreSQL's input functions read it.
 *
 * One reading for both engines: the refusal of a migration whose values do not
 * fit the new type, the values a permitted one keeps, and the count a person
 * is asked about all come from here.
 */

/** A target type family whose Postgres input grammar is modelled below. */
export type ConversionTarget = 'integer' | 'numeric' | 'boolean'

/** Postgres `int4` bounds — `'2147483648'::integer` is "out of range", not a syntax error. */
const INT4_MIN = -2_147_483_648
const INT4_MAX = 2_147_483_647

/**
 * Postgres `int4in`: optional surrounding whitespace, optional sign, one or
 * more decimal digits, nothing else. No decimal point, no exponent, no empty
 * string.
 *
 * Postgres 16 additionally accepts `_` digit separators and `0x`/`0o`/`0b`
 * radix prefixes. They are not modelled: being marginally STRICTER than
 * Postgres can only produce a false alarm the operator sees and reverts, and a
 * hex literal sitting in a text column being migrated to `integer` is not a
 * shape worth the extra grammar.
 */
const DECIMAL_INTEGER = /^[+-]?[0-9]+$/

/**
 * Postgres `numeric_in`: optional sign, digits with at most one decimal point
 * (at least one digit overall), optional exponent. `NaN` / `Infinity` / `inf`
 * are accepted spellings and handled separately below.
 */
const DECIMAL_NUMERIC = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/

/** The non-finite spellings `numeric_in` accepts, lower-cased and unsigned. */
const NUMERIC_NON_FINITE = new Set(['nan', 'infinity', 'inf'])

/**
 * Every spelling Postgres's `parse_bool_with_len` accepts, lower-cased.
 *
 * It matches unique leading PREFIXES of the long forms, which is why `o` is
 * absent (ambiguous between `on` and `off`) while `of` is present.
 */
const BOOLEAN_SPELLINGS = new Set([
  't',
  'tr',
  'tru',
  'true',
  'f',
  'fa',
  'fal',
  'fals',
  'false',
  'y',
  'ye',
  'yes',
  'n',
  'no',
  'on',
  'of',
  'off',
  '1',
  '0',
])

/**
 * The text Postgres would hold for a value SQLite handed back.
 *
 * On Postgres the source column is `VARCHAR`/`TEXT`, so every value IS text and
 * the oracle is a text oracle. SQLite's affinity is looser — a numeric literal
 * inserted into a TEXT-declared column keeps INTEGER or REAL storage — so a
 * non-string is rendered to the text Postgres would have stored before applying
 * the same rule. A BLOB has no such rendering and is refused outright.
 */
export const asPostgresText = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return undefined
}

/** Whether `'<text>'::integer` would succeed in Postgres. */
const convertsToInteger = (text: string): boolean => {
  const trimmed = text.trim()
  if (!DECIMAL_INTEGER.test(trimmed)) return false
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed >= INT4_MIN && parsed <= INT4_MAX
}

/**
 * Whether `'<text>'::numeric` would succeed in Postgres.
 *
 * SYNTAX only. A value whose integer part overflows the declared
 * `NUMERIC(p,s)` is left to the engine: Sovrium's numeric mapping allows 18
 * integer digits, so overflow needs a value above 10^18, and on SQLite the
 * column carries plain `NUMERIC` affinity and is not constrained anyway.
 * Modelling it would add a boundary this guard cannot test against a real
 * Postgres.
 */
const convertsToNumeric = (text: string): boolean => {
  const trimmed = text.trim()
  if (DECIMAL_NUMERIC.test(trimmed)) return true
  return NUMERIC_NON_FINITE.has(trimmed.replace(/^[+-]/, '').toLowerCase())
}

/** Whether `'<text>'::boolean` would succeed in Postgres. */
const convertsToBoolean = (text: string): boolean =>
  BOOLEAN_SPELLINGS.has(text.trim().toLowerCase())

/**
 * Whether one stored value survives the conversion Postgres would perform.
 *
 * `null` is not a conversion — `USING` yields `NULL` for `NULL` — so it is
 * always convertible and never named in a refusal.
 *
 * @public
 */
export const isConvertibleValue = (value: unknown, target: ConversionTarget): boolean => {
  if (value === null || value === undefined) return true
  const text = asPostgresText(value)
  if (text === undefined) return false
  if (target === 'integer') return convertsToInteger(text)
  if (target === 'numeric') return convertsToNumeric(text)
  return convertsToBoolean(text)
}
