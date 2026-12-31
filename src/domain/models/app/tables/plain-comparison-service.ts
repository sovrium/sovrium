/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a row rule on a plain field is compared: a list and one record take the
 * rule's value read here as the kind the field's column keeps, by the readings
 * a worked out field is compared with (`worked-out-comparison-service.ts`).
 *
 * The column itself is compared as it is, so an index on it serves. What a
 * plain column asks differently is said here:
 *
 *  - a number keeps every digit the rule has: one the column does not hold (a
 *    fraction, one out of its range) is a number that differs from them all;
 *  - a number or a yes or no over a text is its text alone;
 *  - an instant finer than a record shows is no other instant;
 *  - a list of one value under `eq` or `neq` is that value.
 *
 * A value that cannot be read as the kind names nothing: it admits no row, for
 * `neq` as for `eq`, and is left out of a list.
 */

import { effectiveKeyType, isRecordKeyShaped, recordKeySpellings } from './record-id-service'
import {
  clauseOf,
  numberOf,
  satisfiesClause,
  SPELLINGS,
  storedOf,
  YES_NO_TEXTS,
  type Scalar,
  type WorkedOutClause,
} from './worked-out-comparison-service'
import { plainStoredKind, type StoredKind } from './worked-out-kind-service'

/**
 * The kind of a plain field: `unique-number` is a link to a key of that type,
 * `document` holds a list or an object, compared by the one text it may be, and
 * `unknown` is a place or a list, which no rule compares.
 */
export type PlainKind = StoredKind | 'unique-number' | 'document' | 'unknown'

/** A field, as far as its kind is read from it. */
interface PlainField {
  readonly name: string
  readonly type?: string | undefined
  readonly allowMultiple?: unknown
  readonly relatedTable?: unknown
  readonly storeMetadata?: unknown
}

/** A table, as far as the kind of its key is read from it. */
export interface KeyedTable {
  readonly name?: string | undefined
  readonly primaryKey?: { readonly type?: string | undefined } | undefined
  readonly source?: unknown
  readonly fields?: readonly PlainField[] | undefined
}

/** The app a rule is read in: its tables, and those accounts are assigned records of. */
export interface RuledApp<T extends KeyedTable = KeyedTable> {
  readonly tables?: readonly T[] | undefined
  readonly auth?: { readonly scopeTables?: readonly string[] | undefined } | undefined
}

/** The plain field types holding no document that a rule can name a text of. */
const NEVER_COMPARED: ReadonlySet<string> = new Set(['geolocation', 'array'])

/** The kinds of the keys a table may have: any other one is a whole number. */
const KEY_KINDS: Readonly<Record<string, PlainKind | undefined>> = {
  text: 'text',
  uuid: 'unique-number',
  composite: undefined,
}

/**
 * The kind of a record's own `id`, which a link to the record keeps too, given
 * the app's `auth.scopeTables`: `undefined` when the config does not tell it.
 */
export const keyKindOf = (
  table: KeyedTable | undefined,
  scopeTables: readonly string[] | undefined
): PlainKind | undefined => {
  if (table?.name === undefined || table.source !== undefined) return undefined
  const own = table.fields?.find(({ name }) => name === 'id')
  if (own?.type !== undefined) return plainStoredKind({ ...own, type: own.type })
  const key = effectiveKeyType(table, scopeTables) ?? 'serial'
  return key in KEY_KINDS ? KEY_KINDS[key] : 'number'
}

/** The kind of a field that is not worked out, or `undefined` when the config does not tell it. */
export const plainKindOf = (
  field: PlainField,
  app: RuledApp | undefined
): PlainKind | undefined => {
  const { type } = field
  if (type === undefined) return undefined
  if (type === 'relationship') {
    const related = app?.tables?.find(({ name }) => name === field.relatedTable)
    return keyKindOf(related, app?.auth?.scopeTables)
  }
  if (NEVER_COMPARED.has(type)) return 'unknown'
  const kind = field.storeMetadata === true ? 'unknown' : plainStoredKind({ ...field, type })
  return kind === 'unknown' ? 'document' : kind
}

const textOf = (value: unknown): readonly string[] | undefined =>
  typeof value === 'object' || value === undefined ? undefined : [String(value)]

/** An instant with more than its milliseconds, which no record shows. */
const FINER_THAN_SHOWN = /\.\d{3}\d*[1-9]/

const instantSpellings = (value: unknown): readonly Scalar[] | undefined => {
  const spellings = SPELLINGS.instant(value)
  const isFiner = typeof value === 'string' && FINER_THAN_SHOWN.test(value)
  return isFiner ? spellings?.slice(1) : spellings
}

const uniqueNumberSpellings = (value: unknown): readonly string[] | undefined => {
  const table = { primaryKey: { type: 'uuid' } }
  return typeof value === 'string' && isRecordKeyShaped(value, table, undefined)
    ? recordKeySpellings(value, table, undefined)
    : undefined
}

/** How a rule's value is read for each kind of plain field. */
const PLAIN_SPELLINGS: Readonly<
  Record<PlainKind, (value: unknown) => readonly Scalar[] | undefined>
> = {
  ...SPELLINGS,
  number: (value) => {
    const numeric = numberOf(value)
    return numeric === undefined ? undefined : [numeric]
  },
  // SQLite keeps a word written in the column as it is, and a record shows it as a yes or a no.
  'yes-no': (value) =>
    SPELLINGS['yes-no'](value)?.flatMap((asked) => [asked, ...YES_NO_TEXTS(asked === true)]),
  instant: instantSpellings,
  text: textOf,
  document: textOf,
  'unique-number': uniqueNumberSpellings,
}

/**
 * The rule as a list asks it of the database, or `undefined` when it admits no
 * row: a value that cannot be read as the kind, no such value left in a list,
 * or a list of several values compared with `eq` or `neq`.
 */
export const projectPlain = (
  kind: PlainKind,
  operator: string,
  value: unknown
): WorkedOutClause | undefined => {
  if (operator !== 'eq' && operator !== 'neq' && operator !== 'in') return undefined
  const asked: readonly unknown[] = Array.isArray(value) ? value : [value]
  if (operator !== 'in' && asked.length !== 1) return undefined
  const values = [...new Set(asked.flatMap((entry) => PLAIN_SPELLINGS[kind](entry) ?? []))]
  return values.length === 0 && asked.length > 0 ? undefined : clauseOf(operator, values)
}

/** A stored value as its database compares it, or `undefined` for one no rule compares. */
const storedPlainOf = (kind: PlainKind, stored: unknown): Scalar | undefined => {
  if (stored === null || stored === undefined) return undefined
  if (kind === 'document') return String(stored)
  if (kind === 'unique-number') return storedOf('text', stored)
  // A value sent for a text is judged as the text its column will hold.
  if (kind === 'text' && typeof stored === 'number') return String(stored)
  return storedOf(kind, stored)
}

/** Whether one record's `stored` value satisfies the rule, as the list answers it. */
export const matchesPlain = (
  kind: PlainKind,
  operator: string,
  stored: unknown,
  value: unknown
): boolean => {
  const clause = projectPlain(kind, operator, value)
  if (clause === undefined) return false
  return satisfiesClause(clause, storedPlainOf(kind, stored), stored)
}
