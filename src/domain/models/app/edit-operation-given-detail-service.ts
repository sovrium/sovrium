/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What each detail of an app as written gives: the tables narrowed to what
 * `tables/given-field-service.ts` follows, and the detail a worked out one
 * reads as. A detail with no name or a table of another shape is left out,
 * never trusted. Pure.
 */

import { givenFieldOf } from './tables/given-field-service'

type Raw = Readonly<Record<string, unknown>>

/** A detail as written, known to have a name. */
type NamedField = Raw & { readonly name: string; readonly type?: string }

/** A table as far as what its details give is followed. */
export interface GivenTable {
  readonly name: string
  readonly fields: readonly NamedField[]
}

const isNamedField = (value: unknown): value is NamedField => {
  if (typeof value !== 'object' || value === null) return false
  const { name, type } = value as Raw
  return typeof name === 'string' && (type === undefined || typeof type === 'string')
}

/** The tables of an app as written, each with the details that have a name. */
export const givenTablesOf = (tables: readonly Raw[]): readonly GivenTable[] =>
  tables.flatMap(({ name, fields }) =>
    typeof name === 'string'
      ? [{ name, fields: Array.isArray(fields) ? fields.filter(isNamedField) : [] }]
      : []
  )

/** The detail `raw`, of the table called `table`, reads as; itself when nothing works it out. */
export const givenIn = (raw: Raw, table: string, tables: readonly GivenTable[]): Raw => {
  const fields = tables.find(({ name }) => name === table)?.fields ?? []
  return isNamedField(raw) ? givenFieldOf(raw, fields, tables) : raw
}
