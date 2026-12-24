/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * Which tables a config change would newly authorise to drop data.
 *
 * `allowDestructive: true` is the operator's standing consent for one table:
 * with it set, the migration engine drops a column whose field disappeared
 * instead of refusing. Setting it is therefore a decision about the rows behind
 * the config, and nothing in `AppSchema` knows anything about those rows — a
 * document that turns it on decodes exactly as cleanly as one that does not.
 *
 * ### Why INTRODUCED rather than merely present
 *
 * A config that has carried the flag for months is the operator's own settled
 * choice, and re-asking about it on every unrelated edit teaches its reader to
 * wave the question through — which is the failure mode a confirmation exists to
 * prevent. What needs consent is the MOMENT the answer changes.
 *
 * ### And whenever a field LEAVES such a table
 *
 * A flag granted once is not consent to every later loss. A candidate that
 * removes a field (by id) from a table carrying the flag is asked about too,
 * whether the flag is new or settled; an edit that removes nothing is never
 * asked about, so the question arrives at the moment data would go rather than
 * on every unrelated edit. See {@link findFieldRemovalsOnDestructiveTables}.
 *
 * ### Why this is asked of the RAW config
 *
 * `applySchemaDefaults` may fill the flag in for a decoded table, so the decoded
 * view cannot tell a default apart from something the author wrote. The question
 * is only answerable of the two documents as they are written.
 */

/** Every `tables[]` entry of a parsed config, or an empty list. */
const tablesOf = (parsed: unknown): ReadonlyArray<Record<string, unknown>> => {
  if (!isRecord(parsed)) return []
  const { tables } = parsed
  return Array.isArray(tables) ? tables.filter((table) => isRecord(table)) : []
}

const tableName = (table: Readonly<Record<string, unknown>>): string =>
  typeof table.name === 'string' ? table.name : ''

const allowsDestructive = (table: Readonly<Record<string, unknown>>): boolean =>
  table.allowDestructive === true

/**
 * Tables the candidate would newly mark `allowDestructive: true`.
 *
 * A table the candidate INTRODUCES with the flag already set counts: nobody has
 * consented to it either, and a new table carrying it is the same decision made
 * in one step rather than two.
 *
 * Both arguments are the `$ref`-RESOLVED configs as PARSED — see the header.
 *
 * @param currentParsed - The config as it stands on disk
 * @param candidateParsed - The config the write would leave behind
 * @returns The names of the newly-destructive tables, in candidate order
 * @public
 */
export const findIntroducedDestructiveTables = (
  currentParsed: unknown,
  candidateParsed: unknown
): readonly string[] => {
  const before = new Set(
    tablesOf(currentParsed)
      .filter((table) => allowsDestructive(table))
      .map((table) => tableName(table))
  )

  return tablesOf(candidateParsed)
    .filter((table) => allowsDestructive(table) && !before.has(tableName(table)))
    .map((table) => tableName(table))
}

/** One table carrying the flag, and the fields a candidate would take out of it. */
export interface DestructiveFieldRemoval {
  /** The table's name in the candidate. */
  readonly table: string
  /** Each leaving field, by name (or `#<id>` when it has none), in current order. */
  readonly fields: readonly string[]
}

/** The `fields[]` entries of one table, or an empty list. */
const fieldsOf = (table: Readonly<Record<string, unknown>>): ReadonlyArray<unknown> =>
  Array.isArray(table.fields) ? table.fields : []

/**
 * A field's identity: its written `id`, else its 1-based position, which is the
 * id the decoder gives a field that declares none.
 */
const fieldIdentity = (field: unknown, index: number): string => {
  const id = isRecord(field) ? field.id : undefined
  return typeof id === 'number' || typeof id === 'string' ? String(id) : String(index + 1)
}

const fieldLabel = (field: unknown, index: number): string =>
  isRecord(field) && typeof field.name === 'string' && field.name.length > 0
    ? field.name
    : `#${fieldIdentity(field, index)}`

const hasTableId = (table: Readonly<Record<string, unknown>>): boolean =>
  typeof table.id === 'number' || typeof table.id === 'string'

/** The current table a candidate table continues: same `id`, else same `name`. */
const matchCurrentTable = (
  current: ReadonlyArray<Record<string, unknown>>,
  candidate: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> | undefined =>
  (hasTableId(candidate) ? current.find((table) => table.id === candidate.id) : undefined) ??
  current.find((table) => tableName(table) !== '' && tableName(table) === tableName(candidate))

/**
 * Fields the candidate would remove from a table that carries
 * `allowDestructive: true` in the candidate — the columns, and the values in
 * them, a migration would then drop.
 *
 * Asked whether the flag is new or long settled: the flag is what lets the drop
 * happen, so a removal from such a table is the loss itself. An edit that
 * removes nothing (an added field, a rename keeping its id, a new label) yields
 * nothing, so it is never asked about.
 *
 * Fields are matched by identity, never by name: a rename keeping its `id`
 * keeps its column. Tables are matched by `id`, else by `name`. A table the
 * candidate drops whole, or introduces, yields nothing here.
 *
 * Both arguments are the `$ref`-RESOLVED configs as PARSED — see the header.
 *
 * @param currentParsed - The config as it stands on disk
 * @param candidateParsed - The config the write would leave behind
 * @returns One entry per such table that loses at least one field, in candidate order
 * @public
 */
export const findFieldRemovalsOnDestructiveTables = (
  currentParsed: unknown,
  candidateParsed: unknown
): readonly DestructiveFieldRemoval[] => {
  const current = tablesOf(currentParsed)

  return tablesOf(candidateParsed).flatMap((candidate) => {
    if (!allowsDestructive(candidate)) return []
    const existing = matchCurrentTable(current, candidate)
    if (existing === undefined) return []
    const kept = new Set(fieldsOf(candidate).map((field, index) => fieldIdentity(field, index)))
    const fields = fieldsOf(existing).flatMap((field, index) =>
      kept.has(fieldIdentity(field, index)) ? [] : [fieldLabel(field, index)]
    )
    return fields.length === 0 ? [] : [{ table: tableName(candidate), fields }]
  })
}
