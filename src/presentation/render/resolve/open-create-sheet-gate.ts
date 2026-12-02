/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mayCreate, type OpenImportGateContext } from './open-import-gate'

/**
 * The render-time gate of a button opening a create sheet: drawn only for a
 * reader the sheet's table lets create records.
 *
 * A sheet bound to a table (`dataSource.table`) opens the row a reader picks;
 * a button carries no row, so the sheet it opens creates one. Such a button is
 * ABSENT for a reader the table's `create` permission refuses, as an import
 * button is ({@link mayCreate}): a New the records API can only refuse is a
 * dead end. A button opening an unbound sheet, a row opening a sheet on its
 * record, and any other action are untouched.
 */

type Json = Readonly<Record<string, unknown>>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null

/** The id a sheet answers to: its own `id`, or the one under its props. */
const sheetIdOf = (node: Json): unknown =>
  node['id'] ?? (isObject(node['props']) ? node['props']['id'] : undefined)

/** Every sheet bound to a table on the page, by its id: the table it creates in. */
export function createSheetTables(components: unknown): ReadonlyMap<string, string> {
  const walk = (node: unknown): readonly (readonly [string, string])[] => {
    if (Array.isArray(node)) return node.flatMap(walk)
    if (!isObject(node)) return []
    const id = sheetIdOf(node)
    const source = node['dataSource']
    const own =
      node['type'] === 'sheet' &&
      typeof id === 'string' &&
      isObject(source) &&
      typeof source['table'] === 'string'
        ? [[id, source['table']] as const]
        : []
    return [...own, ...Object.values(node).flatMap(walk)]
  }
  return new Map(walk(components))
}

/** Keep every node but a button opening a create sheet its reader may not create through. */
export function isOpenCreateSheetAdmitted(
  node: unknown,
  sheets: ReadonlyMap<string, string>,
  ctx: OpenImportGateContext
): boolean {
  if (!isObject(node) || !isObject(node['action'])) return true
  const { action: kind, component } = node['action']
  if (kind !== 'openSheet' || typeof component !== 'string') return true
  const table = sheets.get(component)
  return table === undefined || mayCreate(table, ctx)
}
