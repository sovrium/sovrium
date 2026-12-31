/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A button opening a create sheet: drawn only for a reader the sheet's table
 * lets create records.
 *
 * A sheet bound to a table (`dataSource.table`) opens the row a reader picks;
 * a button carries no row, so the sheet it opens creates one. Such a button is
 * ABSENT for a reader the table's `create` permission refuses, as an import
 * button is ({@link mayCreate}): a New the records API can only refuse is a
 * dead end. A button opening an unbound sheet, a row opening a sheet on its
 * record, and any other action are untouched.
 *
 * The page renderer drops such a button and a press of one of the page's
 * buttons is judged without it, both through {@link opensNoRefusedCreateSheet}.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { mayCreate, type RecordCreateOffer } from './record-create-offer-service'

type Json = Readonly<Record<string, unknown>>

/** The id a sheet answers to: its own `id`, or the one under its props. */
const sheetIdOf = (node: Json): unknown =>
  node['id'] ?? (isRecord(node['props']) ? node['props']['id'] : undefined)

/** The table `node` creates in, by its id, when it is a sheet bound to one. */
const ownSheet = (node: Json): readonly (readonly [string, string])[] => {
  const id = sheetIdOf(node)
  const source = node['dataSource']
  return node['type'] === 'sheet' &&
    typeof id === 'string' &&
    isRecord(source) &&
    typeof source['table'] === 'string'
    ? [[id, source['table']]]
    : []
}

const sheetsIn = (value: unknown): readonly (readonly [string, string])[] => {
  if (Array.isArray(value)) return value.flatMap(sheetsIn)
  if (!isRecord(value)) return []
  return [...ownSheet(value), ...Object.values(value).flatMap(sheetsIn)]
}

/** Every sheet bound to a table on the page, by its id: the table it creates in. */
export const createSheetTables = (components: unknown): ReadonlyMap<string, string> =>
  new Map(sheetsIn(components))

/** True for every node but a button opening a create sheet its reader may not create through. */
export const opensNoRefusedCreateSheet = (
  node: unknown,
  sheets: ReadonlyMap<string, string>,
  offer: RecordCreateOffer
): boolean => {
  if (!isRecord(node) || !isRecord(node['action'])) return true
  const { action: kind, component } = node['action']
  if (kind !== 'openSheet' || typeof component !== 'string') return true
  const table = sheets.get(component)
  return table === undefined || mayCreate(table, offer)
}
