/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rule `tables[].cellColors` must satisfy that needs the table's primary
 * key: run by `AppSchema` (`validateAppDeclarations`), so `sovrium validate`
 * and `sovrium start` refuse the same config with the same sentence. The
 * colours of a record are written to it by its one identifying field, so a
 * table whose records are identified by several fields keeps none.
 */

/** A table, as far as its hand colours are judged. */
interface TableLike {
  readonly name: string
  readonly cellColors?: boolean | undefined
  readonly primaryKey?: { readonly fields?: readonly string[] | undefined } | undefined
}

/** The refusal of one table's hand colours, if any. */
const tableRefusal = (table: TableLike): string | undefined =>
  table.cellColors === true && (table.primaryKey?.fields?.length ?? 0) > 1
    ? `Table "${table.name}": cellColors needs records identified by a single field, and this table's primary key spans several`
    : undefined

/** Every table keeping hand colours judged against its primary key. `true`, or the first refusal. */
export const validateCellColors = (app: {
  readonly tables?: readonly TableLike[] | undefined
}): true | string =>
  (app.tables ?? []).map(tableRefusal).find((refusal) => refusal !== undefined) ?? true
