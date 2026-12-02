/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The names of the people a record sheet's field holds.
 *
 * The record read already names every account a `user` field stores, under
 * `_display`, beside the ids — the labels a grid cell draws a stored person
 * with. The block is read here directly rather than through the grid's
 * `readDisplayLabel` (`runtime/record-display-label.ts`): importing that
 * module puts its shared chunk into the inline-record island's closure, one
 * request more than its frozen chunk count allows.
 *
 * The sheet reads its names there first, so a person held in the field is
 * named however large the directory is; the directory's first page names only
 * a person picked meanwhile, who is not in the loaded record yet. An id
 * neither names stays an id.
 *
 * The loaded record reaches the field's control through
 * {@link LoadedRecordContext}, provided where the sheet draws its record.
 */

import { createContext } from 'react'

type LoadedRecord = Readonly<Record<string, unknown>>

const NO_RECORD: LoadedRecord = {}

/** The record the sheet loaded: its `_display` names what its fields hold. */
export const LoadedRecordContext = createContext<LoadedRecord>(NO_RECORD)

/** A stored value as its list of entries, as text. */
const listOf = (value: unknown): readonly unknown[] => {
  if (Array.isArray(value)) return value
  return value === null || value === undefined ? [] : [value]
}

/**
 * Each account id `field` holds in the loaded record, mapped to the name the
 * records API gave it — an id it could not name is left out, so the next
 * source is asked.
 */
export function heldNamesOf(record: LoadedRecord, field: string): ReadonlyMap<string, string> {
  const ids = listOf(record[field]).map(String)
  const display = record['_display']
  const labels = listOf(
    typeof display === 'object' && display !== null ? (display as LoadedRecord)[field] : undefined
  )
  return new Map(
    ids.flatMap((id, index): readonly (readonly [string, string])[] => {
      const label = labels[index]
      return typeof label === 'string' && label !== '' && label !== id ? [[id, label]] : []
    })
  )
}

/** Each id's name: the loaded record's, else the directory's, else the id itself. */
export const namesOfPeople = (
  ids: readonly string[],
  held: ReadonlyMap<string, string>,
  directory: ReadonlyArray<{ readonly value: string; readonly label: string }>
): readonly string[] =>
  ids.map((id) => held.get(id) ?? directory.find((account) => account.value === id)?.label ?? id)
