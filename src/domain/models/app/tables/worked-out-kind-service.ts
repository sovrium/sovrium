/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the column of a worked out field (formula, rollup, lookup) holds.
 *
 * A row rule compares a value, so it needs the kind of value the database
 * keeps, not the field's type: a formula whose `resultType` is `date` keeps a
 * day, one whose `resultType` is `currency` keeps a text, the greatest of the
 * linked dates is a day, and a lookup through a link to one record keeps what
 * the field it copies keeps.
 *
 * The kind of a formula follows the type of its column
 * (`formulaResultTypeMap`); a unit test beside that map holds the two together.
 * Nothing converts a value to the type written for it when the formula is
 * computed as it is read, or when its column is a text: it is then `read:` as
 * that type wherever it is computed, and so is every copy of it.
 */

import { CHECKBOX_FIELD_TYPES } from './checkbox-literal-service'
import { formulasComputedAtRead } from './formula-clock-notice-service'
import { isNumericFormulaResult } from './formula-result-type-service'
import { DATE_FIELD_TYPES, DATETIME_FIELD_TYPES, NUMBER_FIELD_TYPES } from './stored-value-service'
import { isListColumnField } from './user-list-field-service'

/** The kind of value a column holds. Values joined together are a text. */
export type StoredKind = 'number' | 'yes-no' | 'day' | 'instant' | 'time' | 'text'

/**
 * The kind of a worked out field, or why the config does not tell it:
 *
 *  - `key` — it copies a link or an id, a number or a text by the linked
 *    table's key: compared as a plain link is;
 *  - `read:<kind>` — its value may be anything, and is read as that kind before
 *    it is compared;
 *  - `undeclared` — a formula whose `resultType` names no kind: its value is
 *    read by what the rule holds;
 *  - `unknown` — a rule on it admits no row: the tables it reads were not
 *    given, or it holds a list or a document.
 */
export type WorkedOutKind = StoredKind | `read:${StoredKind}` | 'key' | 'undeclared' | 'unknown'

interface WorkedOutField {
  readonly name: string
  readonly type?: string | undefined
  readonly formula?: unknown
  readonly resultType?: unknown
  readonly aggregation?: unknown
  readonly relationshipField?: unknown
  readonly relatedField?: unknown
  readonly relatedTable?: unknown
  readonly relationType?: unknown
  readonly allowMultiple?: unknown
}

/** A table, as far as the kinds of its fields are read from it. */
export interface WorkedOutTable {
  readonly name?: string | undefined
  readonly fields?: readonly WorkedOutField[] | undefined
}

type Tables = readonly WorkedOutTable[] | undefined

/** A chain of worked out fields deeper than any real config is not followed. */
const DEEPEST = 16

const FORMULA_KINDS: Readonly<Record<string, StoredKind>> = {
  boolean: 'yes-no',
  bool: 'yes-no',
  date: 'day',
  datetime: 'instant',
  timestamp: 'instant',
}

const resultTypeOf = (resultType: unknown): string =>
  typeof resultType === 'string' ? resultType.toLowerCase() : ''

/**
 * The kind of the column a formula's `resultType` declares: a text for any type
 * it does not know, and for none; a list (`text[]`) is not compared.
 */
export const formulaStoredKind = (resultType: unknown): StoredKind | 'unknown' => {
  const declared = resultTypeOf(resultType)
  if (isNumericFormulaResult(declared)) return 'number'
  return declared.endsWith('[]') ? 'unknown' : (FORMULA_KINDS[declared] ?? 'text')
}

/** The plain field types whose column holds a document. */
const OTHER_COLUMN_TYPES: ReadonlySet<string> = new Set([
  'json',
  'sheet',
  'geolocation',
  'attachment',
  'multiple-attachments',
  'signature',
  'array',
  'ai-extract',
  'ai-sentiment',
  'ai-tag',
])

/** The kind of the column of a plain field. A duration is a whole number of seconds. */
export const plainStoredKind = (field: {
  readonly name: string
  readonly type: string
  readonly allowMultiple?: unknown
}): StoredKind | 'unknown' => {
  const { type } = field
  if (isListColumnField(field) || OTHER_COLUMN_TYPES.has(type)) return 'unknown'
  if (NUMBER_FIELD_TYPES.has(type) || type === 'duration') return 'number'
  if (CHECKBOX_FIELD_TYPES.has(type)) return 'yes-no'
  if (DATE_FIELD_TYPES.has(type)) return 'day'
  if (DATETIME_FIELD_TYPES.has(type)) return 'instant'
  return type === 'time' ? 'time' : 'text'
}

/** The result types naming a text, which a formula has wherever it is computed. */
const TEXT_RESULT_TYPES: ReadonlySet<string> = new Set(['text', 'string'])

/** The formulas of a table computed as they are read, found once per table. */
const readFormulasByTable = new WeakMap<WorkedOutTable, ReadonlySet<string>>()

const readFormulasOf = (table: WorkedOutTable): ReadonlySet<string> => {
  const known = readFormulasByTable.get(table)
  if (known !== undefined) return known
  const fields = (table.fields ?? []).map((one) => ({ ...one, type: one.type ?? '' }))
  const found = formulasComputedAtRead(fields)
  // eslint-disable-next-line functional/no-expression-statements -- the answer kept beside its table, so it is worked out once
  readFormulasByTable.set(table, found)
  return found
}

/**
 * The kind of a formula: the one its `resultType` names, kept by its column or,
 * without one, read from its value. The column of a `currency` or a
 * `percentage` is a text, so it is read as a number wherever it is computed.
 */
const formulaKind = (field: WorkedOutField, table: WorkedOutTable): WorkedOutKind => {
  const written = resultTypeOf(field.resultType)
  const kind = formulaStoredKind(written)
  if (kind === 'unknown') return kind
  if (kind === 'text' && !TEXT_RESULT_TYPES.has(written)) {
    return NUMBER_FIELD_TYPES.has(written) ? 'read:number' : 'undeclared'
  }
  return kind === 'text' || readFormulasOf(table).has(field.name) ? `read:${kind}` : kind
}

const linkOf = (field: WorkedOutField, table: WorkedOutTable): WorkedOutField | undefined =>
  table.fields?.find(
    (candidate) => candidate.name === field.relationshipField && candidate.type === 'relationship'
  )

/** The table the link of a rollup or a lookup names. */
const relatedTableOf = (
  field: WorkedOutField,
  table: WorkedOutTable,
  tables: Tables
): WorkedOutTable | undefined => {
  const link = linkOf(field, table)
  return link === undefined ? undefined : tables?.find(({ name }) => name === link.relatedTable)
}

/** The kind of the field a rollup or a lookup reads in the table its link names. */
const relatedKind = (
  field: WorkedOutField,
  table: WorkedOutTable,
  tables: Tables,
  depth: number
): WorkedOutKind => {
  const related = relatedTableOf(field, table, tables)
  if (related === undefined || depth >= DEEPEST) return 'unknown'
  const source = related.fields?.find((candidate) => candidate.name === field.relatedField)
  if (field.relatedField === 'id' || source?.type === 'relationship') return 'key'
  if (source === undefined) return 'unknown'
  return (
    kindAt(source, related, tables, depth + 1) ??
    plainStoredKind({ ...source, type: source.type ?? '' })
  )
}

/** The kind of a rollup: a number, the related field's for an extreme; a list is not compared. */
const rollupKind = (
  field: WorkedOutField,
  table: WorkedOutTable,
  tables: Tables,
  depth: number
): WorkedOutKind => {
  const aggregation = String(field.aggregation).toUpperCase()
  if (aggregation === 'ARRAYUNIQUE') return 'unknown'
  if (aggregation !== 'MIN' && aggregation !== 'MAX') return 'number'
  const kind = relatedKind(field, table, tables, depth)
  // The greatest link has no column of its own, so it is not compared as a link.
  return kind === 'key' ? 'unknown' : kind
}

/**
 * The kinds whose values may be numbers: joined through a link to many, a single
 * one is that number's text.
 */
const MAY_BE_NUMBERS: ReadonlySet<WorkedOutKind> = new Set<WorkedOutKind>([
  'number',
  'read:number',
  'read:text',
  'undeclared',
])

/** The kind of a lookup: the copied field's through a link to one record, else values joined as text. */
const lookupKind = (
  field: WorkedOutField,
  table: WorkedOutTable,
  tables: Tables,
  depth: number
): WorkedOutKind => {
  const relationType = linkOf(field, table)?.relationType ?? 'many-to-one'
  const readsOne = relationType === 'many-to-one' || relationType === 'one-to-one'
  const kind = relatedKind(field, table, tables, depth)
  if (linkOf(field, table) !== undefined && readsOne) return kind
  return MAY_BE_NUMBERS.has(kind) ? 'read:text' : 'text'
}

const kindAt = (
  field: WorkedOutField,
  table: WorkedOutTable,
  tables: Tables,
  depth: number
): WorkedOutKind | undefined => {
  if (field.type === 'formula') return formulaKind(field, table)
  if (field.type === 'rollup') return rollupKind(field, table, tables, depth)
  return field.type === 'lookup' ? lookupKind(field, table, tables, depth) : undefined
}

/**
 * The kind of `field`, declared on `table`, when it is worked out; `undefined`
 * for a plain field. `tables` are the app's: a rollup or a lookup is read from
 * them, and is `unknown` without them.
 */
export const workedOutKindOf = (
  field: WorkedOutField,
  table: WorkedOutTable,
  tables: Tables
): WorkedOutKind | undefined => kindAt(field, table, tables, 0)
