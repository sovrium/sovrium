/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { WRITE_ONLY_PRESENCE_LABELS } from '@/presentation/render/props/write-only-presence-labels'
import { recordDisplayOf } from './record-display-labels'

/** The printed text a page record carries for `field`, when it carries one. */
const textOf = (prose: Readonly<Record<string, unknown>>, field: string): string | undefined => {
  const value = prose[field]
  return typeof value === 'string' && prose[`${field}.raw`] !== undefined ? value : undefined
}

/**
 * A text entry's detail, filled. One its author wrote and the record left empty
 * is marked: that fact is known to be empty and keeps its dash, where a detail
 * written empty says nothing beside the entry's link.
 */
export const filledDetailOf = (
  written: string,
  filled: string
): { readonly detail: string; readonly _detailFilled?: true } => ({
  detail: filled,
  ...(filled === '' && written !== '' && { _detailFilled: true }),
})

/**
 * What a `description-list` entry naming a `field` carries on to the renderer,
 * which draws it BY ITS TYPE: the record's value, its table, and the name a
 * person or a linked record reads as when the record carries one.
 */
export function fieldItemStamp(
  field: string,
  record: Readonly<Record<string, unknown>>,
  prose: Readonly<Record<string, unknown>>,
  tableName: string | undefined
): Readonly<Record<string, unknown>> {
  return {
    _recordValue: record[field] ?? null,
    // A system record has no table to type its fields by: what it reads as
    // (its date-time, its list) is the text the page record carries.
    _recordDisplay:
      recordDisplayOf(record, field) ??
      (tableName === undefined ? textOf(prose, field) : undefined),
    ...(tableName !== undefined ? { _recordTable: tableName } : {}),
  }
}

/**
 * The write-only fields the record names to the reader, each with whether a
 * value is stored: its `_writeOnly` block, the flags the records API answers.
 */
const presenceFlagsOf = (
  record: Readonly<Record<string, unknown>>
): readonly (readonly [string, boolean])[] => {
  const block = record['_writeOnly']
  if (block === null || typeof block !== 'object') return []
  return Object.entries(block).flatMap(([field, set]) =>
    typeof set === 'boolean' ? [[field, set] as const] : []
  )
}

/**
 * A `{ fieldsFrom: table }` entry filled from the bound record: one stamped
 * field entry per value the record holds for the reader. The record was read
 * for her, less the columns she may not read, so a field she may not read has
 * no entry; the renderer keeps the table's declared fields among them, in
 * their declared order, under their labels. Engine keys (`_…`) and the dotted
 * keys a link's labels ride under are not fields. A write-only field carries
 * no value, only its presence flag, so its entry reads « Set » or « Not set »,
 * as the record sheet does.
 */
export function derivedFieldsStamp(
  record: Readonly<Record<string, unknown>>,
  prose: Readonly<Record<string, unknown>>,
  tableName: string | undefined
): Readonly<Record<string, unknown>> {
  const fields = Object.keys(record).filter((key) => !key.startsWith('_') && !key.includes('.'))
  const table = tableName !== undefined ? { _recordTable: tableName } : {}
  const presence = presenceFlagsOf(record).filter(([field]) => !fields.includes(field))
  return {
    fieldsFrom: 'table',
    ...table,
    _derived: [
      ...fields.map((field) => ({ field, ...fieldItemStamp(field, record, prose, tableName) })),
      ...presence.map(([field, set]) => ({
        field,
        _recordValue: null,
        _recordDisplay: set ? WRITE_ONLY_PRESENCE_LABELS.set : WRITE_ONLY_PRESENCE_LABELS.unset,
        ...table,
      })),
    ],
  }
}
