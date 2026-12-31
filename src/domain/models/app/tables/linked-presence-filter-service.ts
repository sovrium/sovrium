/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "Has no linked record" and "has a linked record", on a one-to-many link.
 *
 * Such a field has no column on its table: it is held by the key of the related
 * table. Compiled as a column, `isEmpty` on one matched every record or none on
 * SQLite and failed the query on PostgreSQL. The condition is rewritten here
 * into one the records query compiles against the linked records themselves.
 * On a many-to-many field the records API refuses it, and it is kept as written.
 *
 * Only the linked records the reader may read count, and never one in the
 * trash: a record whose every linked record is hidden from her is one with
 * none, exactly as the record shows it to her. So the condition carries which
 * linked records count (`counted`), filled by the door that knows the reader
 * ({@link withCountedRows}). A condition nobody filled counts none: it can hide
 * what it should have found, never tell that a hidden record exists.
 */

import { toManyLinksRefusedTo, type RelatedReader } from './related-field-read-service'
import { resolveRelationshipForeignKey } from './relationship-foreign-key'
import type { RowReadClause } from './row-level-rule-projection-service'
import type { RowReadAdmission } from './row-read-admission-service'
import type { App } from '@/domain/models/app'

/** The operator a rewritten condition carries; its `field` is the relationship. */
export const LINK_PRESENCE_OPERATOR = 'holdsLinkedRecords'

/** The operators asking whether a field holds something, by what each asks. */
const PRESENCE_OPERATORS: Readonly<Record<string, 'isEmpty' | 'isNotEmpty'>> = {
  isEmpty: 'isEmpty',
  isNull: 'isEmpty',
  isNotEmpty: 'isNotEmpty',
  isNotNull: 'isNotEmpty',
}

/** Which records of the related table count: all, none, or those a rule admits. */
export type CountedRows = 'every-row' | 'no-row' | { readonly rule: unknown }

/** What a rewritten condition carries. */
export interface LinkPresenceValue {
  readonly operator: 'isEmpty' | 'isNotEmpty'
  readonly relatedTable: string
  /** The field of the related table pointing back. */
  readonly key: string
  /** Absent until the reader is judged, and then no linked record counts. */
  readonly counted?: CountedRows
}

/** Whether a filter value is a rewritten "has a linked record" condition. */
export const isLinkPresenceValue = (value: unknown): value is LinkPresenceValue => {
  if (typeof value !== 'object' || value === null) return false
  const { operator, relatedTable, key } = value as Readonly<Record<string, unknown>>
  return (
    (operator === 'isEmpty' || operator === 'isNotEmpty') &&
    typeof relatedTable === 'string' &&
    typeof key === 'string'
  )
}

/** A relationship field, as far as this module reads it. */
interface LinkField {
  readonly name: string
  readonly type?: string
  readonly relationType?: unknown
  readonly relatedTable?: unknown
}

/**
 * Whether a condition asks if a one-to-many link holds any record: only a read
 * of the linked records answers it, never the record itself.
 */
export const asksLinkPresence = (
  fields: readonly LinkField[] | undefined,
  condition: { readonly field: string; readonly operator: string }
): boolean => {
  const field = fields?.find(({ name }) => name === condition.field)
  return (
    Object.hasOwn(PRESENCE_OPERATORS, condition.operator) &&
    field?.type === 'relationship' &&
    field.relationType === 'one-to-many'
  )
}

type Table = NonNullable<App['tables']>[number]

/** The field of the related table pointing back, or `undefined` when nothing says which it is. */
const keyOf = (app: App, table: Table, field: LinkField): string | undefined => {
  const key = resolveRelationshipForeignKey({
    relationshipField: field as Parameters<
      typeof resolveRelationshipForeignKey
    >[0]['relationshipField'],
    parentTableName: table.name,
    childTable: app.tables?.find(({ name }) => name === field.relatedTable),
  })
  return key.resolved ? key.column : undefined
}

/**
 * One condition asking whether a one-to-many link holds any record, read through
 * the linked records, or `undefined` to keep any other as written. For
 * `'system'` (a run nobody started) every linked record counts; a link refused
 * to the reader holds none for her; for anyone else the door judges her next.
 */
export const linkPresenceLeafOf = (
  leaf: Readonly<Record<string, unknown>>,
  context: { readonly app: App; readonly table: Table; readonly reader: RelatedReader | 'system' }
): Readonly<Record<string, unknown>> | undefined => {
  const { app, table, reader } = context
  const { field, operator } = leaf
  if (typeof field !== 'string' || typeof operator !== 'string') return undefined
  const asked = PRESENCE_OPERATORS[operator]
  const link = table.fields.find(({ name }) => name === field) as LinkField | undefined
  if (asked === undefined || link === undefined) return undefined
  if (!asksLinkPresence([link], { field, operator })) return undefined
  const key = keyOf(app, table, link)
  if (key === undefined) return undefined
  const value: LinkPresenceValue = {
    operator: asked,
    relatedTable: String(link.relatedTable),
    key,
    ...countedBeforeReading(app, table.name, field, reader),
  }
  return { field, operator: LINK_PRESENCE_OPERATOR, value }
}

/** What the schema alone says of the linked records that count for `reader`. */
const countedBeforeReading = (
  app: App,
  tableName: string,
  field: string,
  reader: RelatedReader | 'system'
): { readonly counted?: CountedRows } => {
  if (reader === 'system') return { counted: 'every-row' }
  return toManyLinksRefusedTo(app, tableName, reader).has(field) ? { counted: 'no-row' } : {}
}

/** The rewritten condition a leaf carries, when nobody has said which records count yet. */
const uncountedValueOf = (
  leaf: Readonly<Record<string, unknown>>
): LinkPresenceValue | undefined => {
  const { operator, value } = leaf
  if (operator !== LINK_PRESENCE_OPERATOR || !isLinkPresenceValue(value)) return undefined
  return value.counted === undefined ? value : undefined
}

/** Every leaf of a filter tree, through `and` / `or` groups, replaced by what `leaf` answers. */
const mapLeaves = (
  node: unknown,
  leaf: (record: Readonly<Record<string, unknown>>) => unknown
): unknown => {
  if (Array.isArray(node)) return node.map((child) => mapLeaves(child, leaf))
  if (typeof node !== 'object' || node === null) return node
  const record = node as Readonly<Record<string, unknown>>
  return 'operator' in record
    ? leaf(record)
    : Object.fromEntries(
        Object.entries(record).map(([key, child]) => [key, mapLeaves(child, leaf)])
      )
}

/** The related tables of the conditions still waiting for their reader, each once. */
export const uncountedTablesIn = (filter: unknown): readonly string[] => {
  const tablesOf = (node: unknown): readonly string[] => {
    if (Array.isArray(node)) return node.flatMap(tablesOf)
    if (typeof node !== 'object' || node === null) return []
    const record = node as Readonly<Record<string, unknown>>
    if (!('operator' in record)) return Object.values(record).flatMap(tablesOf)
    const value = uncountedValueOf(record)
    return value === undefined ? [] : [value.relatedTable]
  }
  return [...new Set(tablesOf(filter))]
}

/**
 * `filter` with each condition still waiting for its reader told which records
 * of its related table count for her. A table `counted` does not name counts
 * none. Every other node is returned as it came.
 */
export const withCountedRows = <T>(filter: T, counted: ReadonlyMap<string, CountedRows>): T =>
  mapLeaves(filter, (leaf) => {
    const value = uncountedValueOf(leaf)
    if (value === undefined) return leaf
    return { ...leaf, value: { ...value, counted: counted.get(value.relatedTable) ?? 'no-row' } }
  }) as T

/**
 * The records of a table a reader counts: those its row rule admits her
 * (`clause`) among those her list admits (`admission`).
 */
export const countedRowsOf = (clause: RowReadClause, admission: RowReadAdmission): CountedRows => {
  if (clause.kind === 'no-row' || admission.kind === 'no-row') return 'no-row'
  if (clause.kind === 'every-row' && admission.kind === 'every-row') return 'every-row'
  const ruled = clause.kind === 'clause' ? [clause.node] : []
  const granted =
    admission.kind === 'granted-rows' ? [{ field: 'id', operator: 'in', value: admission.ids }] : []
  return { rule: { and: [...ruled, ...granted] } }
}
