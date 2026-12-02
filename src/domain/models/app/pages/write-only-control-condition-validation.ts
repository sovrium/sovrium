/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A control condition on a write-only field's OWN value, deprecated.
 *
 * A button field's `visibleWhen` / `disabledWhen`, a table row action's
 * `visibleWhen` / `disabledWhen` and a record-bound button's `disabledWhen`
 * are judged by the server on the stored record, for everyone who sees the
 * control. A condition there on a write-only field's value (`api_key isEmpty`)
 * therefore tells each of those readers whether a value is set, which the
 * field exists to keep from them. The shape is still accepted for one release
 * and warned about on every run; the presence flag (`_writeOnly.<field>`) on
 * those controls is refused separately (`presence-flag-control-validation`).
 *
 * Read on the RAW config, so a warning names the place the author wrote, at
 * any `and` / `or` depth of the condition.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

type Node = Readonly<Record<string, unknown>>

/** One warning: where the condition sits, and what it means. */
export interface WriteOnlyControlWarning {
  readonly path: string
  readonly message: string
}

/** The release that deprecates the shape, and the one that will refuse it. */
const DEPRECATED_IN = '0.48.0'
const REMOVED_IN = '0.49.0'

/** Every object under `value`, itself included, at any depth. */
const objectsUnder = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(objectsUnder)
  if (!isRecord(value)) return []
  return [value, ...Object.values(value).flatMap(objectsUnder)]
}

/** The write-only fields of each declared table, by table name. */
const writeOnlyFieldsByTable = (config: Node): ReadonlyMap<string, ReadonlySet<string>> => {
  const tables = Array.isArray(config['tables']) ? config['tables'] : []
  return new Map(
    tables.filter(isRecord).map((table) => {
      const fields = Array.isArray(table['fields']) ? table['fields'] : []
      const names = fields
        .filter(isRecord)
        .filter((field) => field['writeOnly'] === true && typeof field['name'] === 'string')
        .map((field) => field['name'] as string)
      return [String(table['name']), new Set(names)] as const
    })
  )
}

/** The write-only fields `condition` reads, at any depth, in the order written. */
const writeOnlyFieldsIn = (
  condition: unknown,
  writeOnly: ReadonlySet<string>
): readonly string[] => [
  ...new Set(
    objectsUnder(condition)
      .map((node) => node['field'])
      .filter((field): field is string => typeof field === 'string' && writeOnly.has(field))
  ),
]

const messageOf = (control: string, option: string, field: string): string =>
  `\`${option}\` of ${control} reads write-only field "${field}" and is deprecated since ${DEPRECATED_IN} and will be refused from ${REMOVED_IN}. A condition on a write-only field's own value tells every reader of the control whether a value is set: draw what depends on it with \`visibility.record\` on \`_writeOnly.${field}\`, and stop the run with a guard step in the automation.`

/** The warnings of one control's `options`, the control named by `control`. */
const controlWarnings = (input: {
  readonly node: Node
  readonly options: readonly string[]
  readonly control: string
  readonly path: string
  readonly writeOnly: ReadonlySet<string> | undefined
}): readonly WriteOnlyControlWarning[] => {
  const { node, options, control, path, writeOnly } = input
  if (writeOnly === undefined || writeOnly.size === 0) return []
  return options.flatMap((option) =>
    writeOnlyFieldsIn(node[option], writeOnly).map((field) => ({
      path: `${path}.${option}`,
      message: messageOf(control, option, field),
    }))
  )
}

/** The button fields' warnings, table by table. */
const buttonFieldWarnings = (
  config: Node,
  byTable: ReadonlyMap<string, ReadonlySet<string>>
): readonly WriteOnlyControlWarning[] => {
  const tables = Array.isArray(config['tables']) ? config['tables'] : []
  return tables.flatMap((table: unknown, tableIndex) => {
    if (!isRecord(table) || !Array.isArray(table['fields'])) return []
    const tableName = String(table['name'])
    return table['fields'].flatMap((field: unknown, fieldIndex) => {
      if (!isRecord(field) || field['type'] !== 'button') return []
      const path = `tables[${String(tableIndex)}].fields[${String(fieldIndex)}]`
      return controlWarnings({
        node: field,
        options: ['visibleWhen', 'disabledWhen'],
        control: `button field "${String(field['name'])}" on table "${tableName}" (${path})`,
        path,
        writeOnly: byTable.get(tableName),
      })
    })
  })
}

/** The table a node binds, when it declares a `dataSource.table`. */
const boundTableOf = (node: Node): string | undefined => {
  const source = node['dataSource']
  return isRecord(source) && typeof source['table'] === 'string' ? source['table'] : undefined
}

/** The row actions of a table component at `path`, judged on its bound table. */
const rowActionWarnings = (
  node: Node,
  path: string,
  writeOnly: ReadonlySet<string> | undefined
): readonly WriteOnlyControlWarning[] => {
  const columns = Array.isArray(node['columns']) ? node['columns'] : []
  return columns.flatMap((column: unknown, columnIndex) => {
    if (!isRecord(column) || !Array.isArray(column['actions'])) return []
    return column['actions'].flatMap((action: unknown, actionIndex) => {
      if (!isRecord(action)) return []
      const actionPath = `${path}.columns[${String(columnIndex)}].actions[${String(actionIndex)}]`
      const label = typeof action['label'] === 'string' ? ` "${action['label']}"` : ''
      return controlWarnings({
        node: action,
        options: ['visibleWhen', 'disabledWhen'],
        control: `row action${label} (${actionPath})`,
        path: actionPath,
        writeOnly,
      })
    })
  })
}

/** The warnings of the page node at `path`, whose nearest bound table is `table`. */
const pageNodeWarnings = (
  node: Node,
  path: string,
  writeOnly: ReadonlySet<string> | undefined
): readonly WriteOnlyControlWarning[] => {
  if (node['type'] === 'table') return rowActionWarnings(node, path, writeOnly)
  if (node['type'] !== 'button') return []
  return controlWarnings({
    node,
    options: ['disabledWhen'],
    control: `the record button at ${path}`,
    path,
    writeOnly,
  })
}

/** Every warning under the page value at `path`, the nearest bound table carried down. */
const walkPage = (
  value: unknown,
  path: string,
  table: string | undefined,
  byTable: ReadonlyMap<string, ReadonlySet<string>>
): readonly WriteOnlyControlWarning[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      walkPage(item, `${path}[${String(index)}]`, table, byTable)
    )
  }
  if (!isRecord(value)) return []
  const bound = boundTableOf(value) ?? table
  const own = bound === undefined ? [] : pageNodeWarnings(value, path, byTable.get(bound))
  const nested = Object.entries(value)
    .filter(([key]) => key !== 'columns')
    .flatMap(([key, child]) => walkPage(child, `${path}.${key}`, bound, byTable))
  return [...own, ...nested]
}

/**
 * One warning per condition on a write-only field's own value in a button
 * field's, a row action's or a record-bound button's control options, on the
 * raw config. Button fields first, then pages, each in declaration order.
 */
export const collectWriteOnlyControlWarnings = (
  config: unknown
): readonly WriteOnlyControlWarning[] => {
  if (!isRecord(config)) return []
  const byTable = writeOnlyFieldsByTable(config)
  if ([...byTable.values()].every((fields) => fields.size === 0)) return []
  return [
    ...buttonFieldWarnings(config, byTable),
    ...walkPage(config['pages'], 'pages', undefined, byTable),
  ]
}
