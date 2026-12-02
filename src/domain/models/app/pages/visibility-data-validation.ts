/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Boot refusals for `visibility.data`: the table it names must be declared,
 * and every field its filter names must be one of that table's.
 *
 * Both mistakes are SILENT at runtime: a gate naming nothing matches nothing,
 * so its `exists: false` half shows forever and the page looks complete. So
 * they are refused at load, naming the table or the field.
 *
 * A filter value naming `$record.*` is refused for the same reason. The gate
 * is asked once per request, not per row, so nothing resolves the token: it
 * stays a literal string, matches no record, and the `exists: false` half is
 * drawn on every row of a list. An escaped `\$record.` is text, and passes.
 *
 * Both positions a visibility block is read at are checked: the component's
 * own `visibility` and the legacy `props.visibility`. The walk is the raw
 * config's (`collectComponents`) over the pages and the shared components, so
 * a gate at any depth is reached.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isSystemFieldName } from '@/domain/models/app/tables/system-fields'
import { collectComponents } from './components/component-field-references'

/** `tableName → declared field names`, from the config as written. */
const declaredTables = (config: unknown): ReadonlyMap<string, readonly string[]> => {
  const tables = isRecord(config) ? config['tables'] : undefined
  if (!Array.isArray(tables)) return new Map()
  return new Map(
    tables.flatMap((table: unknown) => {
      if (!isRecord(table) || typeof table['name'] !== 'string') return []
      const fields = Array.isArray(table['fields']) ? table['fields'] : []
      const names = fields.flatMap((field: unknown) =>
        isRecord(field) && typeof field['name'] === 'string' ? [field['name']] : []
      )
      return [[table['name'], names] as const]
    })
  )
}

/** The `visibility.data` blocks of one node, from both positions. */
const ownDataGatesOf = (
  node: Readonly<Record<string, unknown>>
): readonly Readonly<Record<string, unknown>>[] => {
  const { props } = node
  const positions = [node['visibility'], isRecord(props) ? props['visibility'] : undefined]
  return positions.flatMap((visibility) =>
    isRecord(visibility) && isRecord(visibility['data']) ? [visibility['data']] : []
  )
}

/** The records of a list, or none. */
const recordsOf = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

/**
 * The `visibility.data` blocks of one component: its own, and on a `command`
 * those of its authored groups and items, which take the same gate and carry
 * no `type` of their own (so the component walk never yields them).
 */
const dataGatesOf = (
  component: Readonly<Record<string, unknown>>
): readonly Readonly<Record<string, unknown>>[] => {
  const rows =
    component['type'] === 'command'
      ? recordsOf(component['groups']).flatMap((group) => [group, ...recordsOf(group['items'])])
      : []
  return [component, ...rows].flatMap(ownDataGatesOf)
}

/** The field names a gate's filter names, as written. */
const filterFieldsOf = (gate: Readonly<Record<string, unknown>>): readonly string[] => {
  const { filter } = gate
  if (!Array.isArray(filter)) return []
  return filter.flatMap((condition: unknown) =>
    isRecord(condition) && typeof condition['field'] === 'string' ? [condition['field']] : []
  )
}

/** An unescaped `$record.` token, which a request-level read never resolves. */
const RECORD_TOKEN = /(?<!\\)\$record\./

/** The `$record.*` strings a filter condition's value holds, as written. */
const recordTokensOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string' && RECORD_TOKEN.test(item)
  )

/** The refusals of the `$record.*` values a gate's filter compares to. */
const recordValueViolationsOf = (
  type: string,
  gate: Readonly<Record<string, unknown>>
): readonly string[] => {
  const { filter } = gate
  if (!Array.isArray(filter)) return []
  return filter
    .filter(isRecord)
    .flatMap((condition) =>
      recordTokensOf(condition['value']).map(
        (token) =>
          `${type}.visibility.data.filter: field '${String(condition['field'])}' compares to '${token}', which a data gate never resolves: it is asked once per request, not per row, so the value would match no record. Compare to a literal, $currentUser.* or $param.<name>.`
      )
    )
}

/** The refusals of one gate on a component of `type`. */
const violationsOf = (
  type: string,
  gate: Readonly<Record<string, unknown>>,
  tables: ReadonlyMap<string, readonly string[]>
): readonly string[] => {
  const { table } = gate
  if (typeof table !== 'string') return []
  const declared = tables.get(table)
  if (declared === undefined) {
    return [
      `${type}.visibility.data.table: table '${table}' is not declared. Declared tables: ${[...tables.keys()].join(', ') || 'none'}`,
    ]
  }
  const unknownFields = filterFieldsOf(gate)
    .filter((field) => !declared.includes(field) && !isSystemFieldName(field))
    .map(
      (field) =>
        `${type}.visibility.data.filter: field '${field}' not found in table '${table}'. Available: ${declared.join(', ')}`
    )
  return [...unknownFields, ...recordValueViolationsOf(type, gate)]
}

/**
 * Refuse every `visibility.data` gate naming an undeclared table, a filter
 * field its table lacks, or a `$record.*` filter value.
 *
 * @returns one message per mistake, empty when the config is clean
 */
export function validateDataVisibilityGates(config: unknown): readonly string[] {
  if (!isRecord(config)) return []
  const tables = declaredTables(config)
  // The pages, and the shared components a page references by name.
  return collectComponents([config['pages'], config['components']]).flatMap((component) =>
    dataGatesOf(component).flatMap((gate) => violationsOf(String(component['type']), gate, tables))
  )
}
