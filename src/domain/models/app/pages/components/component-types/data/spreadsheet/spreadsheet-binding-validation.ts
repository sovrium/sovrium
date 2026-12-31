/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `spreadsheet` component edits one `sheet` field of a declared table. A
 * component naming a table the app does not declare, or a field of that table
 * that is not a sheet (or that it does not have), would draw nothing and write
 * nowhere, so it is refused wherever a config is read (`validate`, `start` and
 * `build` alike), naming the page, the table and the field.
 *
 * Pure: no I/O, no schema import.
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/** Each declared table name, with the type of each of its fields. */
const declaredFieldTypes = (config: unknown): ReadonlyMap<string, ReadonlyMap<string, unknown>> => {
  const tables = isRecord(config) && Array.isArray(config['tables']) ? config['tables'] : []
  return new Map(
    tables.flatMap((table: unknown) => {
      if (!isRecord(table) || typeof table['name'] !== 'string') return []
      const fields = Array.isArray(table['fields']) ? table['fields'] : []
      const types = fields.flatMap((field: unknown) =>
        isRecord(field) && typeof field['name'] === 'string'
          ? [[field['name'], field['type']] as const]
          : []
      )
      return [[table['name'], new Map(types)] as const]
    })
  )
}

/** The refusal for one spreadsheet of `page`, or `undefined` when it names a sheet field. */
const checkSpreadsheet = (
  page: string,
  node: Readonly<Record<string, unknown>>,
  tables: ReadonlyMap<string, ReadonlyMap<string, unknown>>
): string | undefined => {
  const { table, field } = node
  if (typeof table !== 'string' || typeof field !== 'string') return undefined
  const fields = tables.get(table)
  if (fields === undefined) {
    return `Page "${page}": a spreadsheet names table "${table}", which the app does not declare`
  }
  if (fields.get(field) === 'sheet') return undefined
  return `Page "${page}": a spreadsheet names field "${field}" of table "${table}", which is not a sheet field of that table`
}

/**
 * Refuse every spreadsheet whose table is not declared or whose field is not
 * a `sheet` field of it.
 *
 * @returns one message per offending component, empty otherwise
 */
export function validateSpreadsheetBindings(config: unknown): readonly string[] {
  const pages = isRecord(config) && Array.isArray(config['pages']) ? config['pages'] : []
  const tables = declaredFieldTypes(config)
  return pages.flatMap((page: unknown) => {
    if (!isRecord(page)) return []
    const name = typeof page['name'] === 'string' ? page['name'] : String(page['path'] ?? '')
    return objectNodes(page['components'])
      .filter((node) => node['type'] === 'spreadsheet')
      .flatMap((node) => {
        const refusal = checkSpreadsheet(name, node, tables)
        return refusal === undefined ? [] : [refusal]
      })
  })
}
