/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The lists a later import leaves out whole, because it cannot tell which
 * record is which or has nowhere to put them: a sheet whose rows are known by
 * their number alone, once its records are in the app; a list whose table was
 * taken out of the app; one whose table no longer keeps the ids its records
 * came with. Writing any of them would write one record over another, add each
 * a second time, or put back what a person removed.
 */

import { SOURCE_ID_FIELD } from './field-type-mappings'
import { broughtValues, listKeyOf, type LastImport } from './last-import-service'
import { sourceIdOf } from './match-compare-service'
import { draftMatch, type MatchDraft } from './match-draft-service'
import { identifiedFieldOf } from './match-identity-service'
import { recordIdsOf } from './match-lists-service'
import type { TablePlace } from './match-tables-service'

type Rows = ReadonlyMap<string, readonly Readonly<Record<string, unknown>>[]>

/** Why a list is left out. */
export type LeftReason = 'unidentified' | 'table-removed' | 'ids-removed'

/** One list left out, and what the app holds of it. */
export interface LeftList {
  readonly place: TablePlace
  readonly reason: LeftReason
  /** How many of its records the app holds now. */
  readonly records: number
}

/** What the app holds, as far as telling its lists reads it. */
export interface HeldLists {
  readonly rows: Rows
  readonly binned: Rows
  readonly last: LastImport
}

/** The ids each table holds, in the bin or not, or is remembered to have held. */
export const heldIdsOf = ({
  rows,
  binned,
  last,
}: HeldLists): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    [...new Set([...rows.keys(), ...binned.keys(), ...last.records.keys()])].map(
      (table) =>
        [
          table,
          new Set([
            ...[...(rows.get(table) ?? []), ...(binned.get(table) ?? [])].map(sourceIdOf),
            ...(last.records.get(table)?.keys() ?? []),
          ]),
        ] as const
    )
  )

const FIRST_ROW = 'row-1'

/** The ids of a list's records the app has, or had, by the number of their row. */
const numberedIds = (
  { places, input }: MatchDraft,
  place: TablePlace,
  heldIds: ReadonlyMap<string, ReadonlySet<string>>
): readonly string[] => {
  const { sourceId } = place.source
  const { from, file, identities } = input
  const idOf = recordIdsOf({
    ...{ places, from, heldIds, decisions: file.decisions ?? [] },
    identities: { ...identities, [sourceId]: 'row-position' },
  })
  const prefix = idOf(sourceId, FIRST_ROW).slice(0, -FIRST_ROW.length)
  return [...(heldIds.get(place.name) ?? [])].filter(
    (id) => id.startsWith(prefix) && /^row-\d+$/.test(id.slice(prefix.length))
  )
}

/** Whether a column tells apart the records a sheet left by the number of their row. */
const tellsApart = (
  draft: MatchDraft,
  place: TablePlace,
  ids: readonly string[],
  { rows, binned, last }: HeldLists
): boolean => {
  const field = identifiedFieldOf(draft, place.source)
  if (field === undefined) return false
  const cells = new Map(
    [...(binned.get(place.name) ?? []), ...(rows.get(place.name) ?? [])].map(
      (row) => [sourceIdOf(row), row] as const
    )
  )
  const past = last.records.get(place.name)
  const values = ids
    .map((id) => (past?.has(id) === true ? broughtValues(past.get(id)) : cells.get(id))?.[field])
    .filter((value) => value !== undefined && value !== null && value !== '')
    .map(String)
  return new Set(values).size === values.length
}

/** Whether a list known by the number of its rows, now or before, can no longer be told apart. */
const unidentifiedOf = (
  draft: MatchDraft,
  place: TablePlace,
  held: HeldLists,
  heldIds: ReadonlyMap<string, ReadonlySet<string>>
): readonly LeftList[] => {
  const { identities, identifiedBy } = draft.input
  const { sourceId } = place.source
  const byColumn = identifiedBy?.has(sourceId) === true
  if (!byColumn && identities[sourceId] !== 'row-position') return []
  const ids = numberedIds(draft, place, heldIds)
  if (ids.length === 0 || (byColumn && tellsApart(draft, place, ids, held))) return []
  const live = new Set((held.rows.get(place.name) ?? []).map(sourceIdOf))
  return [{ place, reason: 'unidentified', records: ids.filter((id) => live.has(id)).length }]
}

const leftOf = (draft: MatchDraft, held: HeldLists): readonly LeftList[] => {
  const { places, input } = draft
  const heldIds = heldIdsOf(held)
  return places.flatMap((place): readonly LeftList[] => {
    const { source, target, decision, name } = place
    if (decision === undefined) return []
    if (target === undefined) {
      return Object.hasOwn(held.last.fields, decision.into)
        ? [{ place, reason: 'table-removed', records: 0 }]
        : []
    }
    const past = [...(held.last.records.get(name) ?? [])].filter(
      ([, { list }]) => list === listKeyOf(input.from, source.sourceId)
    )
    if (past.length > 0 && !target.fields.some((field) => field.name === SOURCE_ID_FIELD)) {
      return [{ place, reason: 'ids-removed', records: past.length }]
    }
    return unidentifiedOf(draft, place, held, heldIds)
  })
}

/** The draft without the lists a later import leaves out, and those lists. */
export const withoutLeftLists = (
  draft: MatchDraft,
  held: HeldLists
): { readonly draft: MatchDraft; readonly left: readonly LeftList[] } => {
  const left = leftOf(draft, held)
  if (left.length === 0) return { draft, left }
  const out = new Set(left.map(({ place }) => place.source))
  const { input } = draft
  const base = { ...input.base, tables: input.base.tables.filter((table) => !out.has(table)) }
  return { draft: draftMatch({ ...input, base }), left }
}
