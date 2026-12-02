/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules a record-bound timeline's Gantt keys must satisfy that need its
 * table's fields: run by `AppSchema` (`validateAppDeclarations`), so `sovrium
 * validate` and `sovrium start` refuse the same config with the same sentence,
 * naming the page.
 *
 * - a summary of any function but `count` names a `field`;
 * - its `field` and `capacityField` are number fields of the bound table (a
 *   lookup, rollup or formula is accepted: a non-numeric value counts as empty);
 * - a `utilization` summary has a `capacityField` and a `groupBy`;
 * - `criticalPath` sits beside `showDependencies: true`.
 *
 * Only a `timeline` with a `dataSource.table` is judged: the structural rail
 * reads no record. The walk is the loose-typed recursion of the sibling page
 * validators, so a timeline nested in a container is found too.
 */

/** A field, as far as a summary reads it. */
interface FieldLike {
  readonly name: string
  readonly type: string
}

/** A table, as far as a timeline summary is judged. */
interface TableLike {
  readonly name: string
  readonly fields: readonly FieldLike[]
}

/** The minimal app shape the rules read. */
interface AppForTimelineGanttValidation {
  readonly tables?: readonly TableLike[] | undefined
  readonly pages?: unknown
}

type Bag = Readonly<Record<string, unknown>>

/** The field types whose value a summary can add up. */
const NUMBER_FIELD_TYPES: ReadonlySet<string> = new Set([
  'number',
  'integer',
  'decimal',
  'currency',
  'percentage',
  'duration',
  'rating',
  'lookup',
  'rollup',
  'formula',
])

const bagOf = (value: unknown): Bag | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Bag) : undefined

/** The table a record-bound timeline reads, or `undefined` for any other node. */
const timelineTableOf = (node: Bag): string | undefined => {
  if (node['type'] !== 'timeline') return undefined
  const table = bagOf(node['dataSource'])?.['table']
  return typeof table === 'string' ? table : undefined
}

/** The refusal of one summary field that is not a number field, if it is not. */
const numberFieldRefusal = (
  page: string,
  table: TableLike | undefined,
  field: unknown
): string | undefined => {
  if (typeof field !== 'string' || table === undefined) return undefined
  const declared = table.fields.find((f) => f.name === field)
  return declared !== undefined && NUMBER_FIELD_TYPES.has(declared.type)
    ? undefined
    : `Page "${page}": a timeline summary reads "${field}", which is not a number field of table "${table.name}"`
}

/** The first refusal of a timeline's summary, if it has one. */
const summaryRefusal = (
  page: string,
  props: Bag,
  table: TableLike | undefined
): string | undefined => {
  const summary = bagOf(props['summary'])
  if (summary === undefined) return undefined
  const fn = String(summary['function'])
  if (fn !== 'count' && typeof summary['field'] !== 'string') {
    return `Page "${page}": a timeline summary of ${fn} needs a field`
  }
  const fieldRefusal =
    numberFieldRefusal(page, table, summary['field']) ??
    numberFieldRefusal(page, table, summary['capacityField'])
  if (fieldRefusal !== undefined) return fieldRefusal
  const lanes = typeof props['groupBy'] === 'string'
  return fn === 'utilization' && (typeof summary['capacityField'] !== 'string' || !lanes)
    ? `Page "${page}": a timeline utilization needs a capacityField and a groupBy`
    : undefined
}

/** The first refusal of one record-bound timeline. */
const timelineRefusal = (
  page: string,
  node: Bag,
  tables: readonly TableLike[]
): string | undefined => {
  const tableName = timelineTableOf(node)
  if (tableName === undefined) return undefined
  const props = bagOf(node['props']) ?? {}
  const refused = summaryRefusal(
    page,
    props,
    tables.find((t) => t.name === tableName)
  )
  if (refused !== undefined) return refused
  return props['criticalPath'] === true && props['showDependencies'] !== true
    ? `Page "${page}": a timeline's criticalPath needs showDependencies`
    : undefined
}

/** Every refusal under `node`, in document order. */
const refusalsUnder = (
  page: string,
  node: unknown,
  tables: readonly TableLike[]
): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap((entry) => refusalsUnder(page, entry, tables))
  const bag = bagOf(node)
  if (bag === undefined) return []
  const own = timelineRefusal(page, bag, tables)
  const nested = Object.values(bag).flatMap((child) => refusalsUnder(page, child, tables))
  return own === undefined ? nested : [own, ...nested]
}

/**
 * Validate every record-bound timeline's Gantt keys: `true`, or the first
 * refusal, naming its page.
 */
export const validateTimelineGantts = (app: AppForTimelineGanttValidation): string | true => {
  if (!Array.isArray(app.pages)) return true
  const tables = app.tables ?? []
  const first = app.pages
    .flatMap((page: unknown) => {
      const bag = bagOf(page)
      if (bag === undefined) return []
      return refusalsUnder(String(bag['name'] ?? bag['path']), bag['components'], tables)
    })
    .at(0)
  return first ?? true
}
