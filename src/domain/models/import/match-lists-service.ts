/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The id each record is kept under, in a table of the app that may hold
 * several source lists.
 *
 * The first list keeps the ids its source gives; a later one, sent there by a
 * corrected decision, writes `<source table>:<id>`, so two lists numbered the
 * same way never write over each other. Which one is the first is read from
 * what the table already holds, and otherwise from the order of the decisions:
 * a list that was kept apart until a person settled it is never the first.
 */

import type { ImportDecision } from './import-match-file'
import type { TablePlace } from './match-tables-service'
import type { RecordIdentity } from './tabular-adapter-service'

/** What the id of a record added by its name alone starts with. */
export const NAME_ID_PREFIX = 'name:'

/** Whether an id says no more than the place of a row in its sheet. */
export const isRowNumber = (id: string): boolean => /^(?:.*:)?row-\d+$/.test(id)

/** What telling the lists of one table apart reads. */
export interface ListsInput {
  readonly places: readonly TablePlace[]
  readonly decisions: readonly ImportDecision[]
  readonly from: string
  readonly identities: Readonly<Record<string, RecordIdentity>>
  /** The ids the app's tables hold now, by table. */
  readonly heldIds: ReadonlyMap<string, ReadonlySet<string>>
}

const settledLate = (decision: ImportDecision): boolean => decision.couldBe !== undefined

/** The lists that go into one table, first one first: `<from>\u0000<source>`. */
const listsOf = (input: ListsInput, table: string): readonly string[] => {
  const { decisions, from, places } = input
  const into = decisions.filter((decision) => decision.into === table)
  return [
    ...new Set([
      ...into.filter((one) => !settledLate(one)).map((one) => `${one.from}\u0000${one.source}`),
      ...into.filter(settledLate).map((one) => `${one.from}\u0000${one.source}`),
      ...places
        .filter((place) => place.name === table)
        .map((place) => `${from}\u0000${place.decision?.source ?? place.source.name}`),
    ]),
  ]
}

const laterId = (place: TablePlace, id: string): string => `${place.source.name}:${id}`

/** Whether a list is the first one of its table: its records keep their bare ids. */
const isFirst = (input: ListsInput, place: TablePlace): boolean => {
  const lists = listsOf(input, place.name)
  if (lists.length < 2) return true
  const held = [...(input.heldIds.get(place.name) ?? [])].filter(
    (id) => !id.startsWith(NAME_ID_PREFIX)
  )
  const holds = new Set(held)
  const ids = place.source.records.map((record) => record.sourceId)
  if (ids.some((id) => holds.has(laterId(place, id)))) return false
  // Two sheets both have a `row-1`, so a row number held proves nothing.
  if (input.identities[place.source.sourceId] !== 'row-position' && held.length > 0) {
    return ids.some((id) => holds.has(id))
  }
  return lists[0] === `${input.from}\u0000${place.decision?.source ?? place.source.name}`
}

/** The tables more than one list goes into: what they hold must be read to tell the lists apart. */
export const sharedTables = (
  input: Pick<ListsInput, 'places' | 'decisions' | 'from'>
): readonly string[] =>
  [...new Set(input.places.flatMap((one) => (one.target === undefined ? [] : [one.name])))].filter(
    (table) => listsOf({ ...input, identities: {}, heldIds: new Map() }, table).length > 1
  )

/** The id a record is kept under, by its table and its id in the source. */
export type RecordIdOf = (table: string, record: string) => string

/** Settle the ids of every list of a run. */
export const recordIdsOf = (input: ListsInput): RecordIdOf => {
  const later = new Map(
    input.places
      .filter((place) => place.target !== undefined && !isFirst(input, place))
      .map((place) => [place.source.sourceId, place] as const)
  )
  return (table, record) => {
    const place = later.get(table)
    return place === undefined ? record : laterId(place, record)
  }
}
