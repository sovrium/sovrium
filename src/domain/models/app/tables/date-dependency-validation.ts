/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules `tables[].dateDependencies` must satisfy that need the table's
 * fields: run by `AppSchema` (`validateAppDeclarations`), so `sovrium
 * validate` and `sovrium start` refuse the same config with the same sentence.
 * `mode` and `gap` are refused by the schema itself.
 */

/** A field, as far as a dependency names it. */
interface FieldLike {
  readonly name: string
  readonly type: string
  readonly relatedTable?: unknown
  readonly relationType?: unknown
}

/** A table, as far as its date dependencies are judged. */
interface TableLike {
  readonly name: string
  readonly fields: readonly FieldLike[]
  readonly dateDependencies?:
    { readonly start: string; readonly end: string; readonly predecessors: string } | undefined
}

const DATE_KINDS: ReadonlySet<string> = new Set(['date', 'datetime'])

/** Whether `field` is a relationship from `tableName` to itself that names predecessors. */
const linksItself = (field: FieldLike | undefined, tableName: string): boolean =>
  field !== undefined &&
  field.type === 'relationship' &&
  field.relatedTable === tableName &&
  (field.relationType === 'many-to-one' || field.relationType === 'many-to-many')

/** The refusal of a start or end that is not a date, or of two of different kinds. */
const datesRefusal = (
  table: TableLike,
  dependencies: NonNullable<TableLike['dateDependencies']>
): string | undefined => {
  const prefix = `Table "${table.name}": dateDependencies`
  const typeOf = (name: string) => table.fields.find((field) => field.name === name)?.type
  const notADate = (['start', 'end'] as const).find(
    (key) => !DATE_KINDS.has(typeOf(dependencies[key]) ?? '')
  )
  if (notADate !== undefined) {
    return `${prefix}.${notADate} names "${dependencies[notADate]}", which is not a date or datetime field of the table`
  }
  return typeOf(dependencies.start) === typeOf(dependencies.end)
    ? undefined
    : `${prefix}.start and end must both be date fields or both be datetime fields`
}

/** The refusal of one table's dependency, if any. */
const tableRefusal = (table: TableLike): string | undefined => {
  const dependencies = table.dateDependencies
  if (dependencies === undefined) return undefined
  const link = table.fields.find((field) => field.name === dependencies.predecessors)
  return (
    datesRefusal(table, dependencies) ??
    (linksItself(link, table.name)
      ? undefined
      : `Table "${table.name}": dateDependencies.predecessors names "${dependencies.predecessors}", which is not a link from the table to itself`)
  )
}

/** Every table's date dependency judged against its fields. `true`, or the first refusal. */
export const validateDateDependencies = (app: {
  readonly tables?: readonly TableLike[] | undefined
}): true | string =>
  (app.tables ?? []).map(tableRefusal).find((refusal) => refusal !== undefined) ?? true
