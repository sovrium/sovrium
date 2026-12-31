/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The scratch table a rebuild copies into: its `CREATE TABLE` DDL, the
 * constraint names it borrows while the live table still holds the canonical
 * ones, and its foreign keys to itself. Split out of `migration-utils.ts`,
 * which runs the copy and the swap.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { generateCreateTableSQL, type TableDdlOptions } from './create-table-sql'
import type { TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'

/**
 * One inline constraint the scratch table carries under a borrowed name: the
 * name the generator emitted (`canonical`) and the one the scratch table used
 * instead (`scoped`), so the swap can put back exactly the former.
 */
export type ScopedConstraint = { readonly canonical: string; readonly scoped: string }

/**
 * The table-prefixed constraint names in `ddl`, each with the scratch-table
 * name it is built under.
 *
 * A name is table-prefixed when it starts with the physical relation's name
 * or with the table's derived name — they differ for a view-backed table,
 * whose rows live in `<name>_base` while its constraints are named after
 * `<name>` (`orders_code_key`). Both kinds name catalog objects the live table
 * still holds while the scratch table is built (Postgres:
 * `relation "orders_code_key" already exists`), so both are re-scoped. The
 * longer prefix is tried first, so `orders_base_x` stays `…_temp_x`. Names
 * that are not table-prefixed (`check_<column>_<suffix>`) are per-table on
 * both dialects and stay as they are.
 */
const scopeConstraintNames = (
  ddl: string,
  prefixes: readonly string[],
  tempTableName: string
): readonly ScopedConstraint[] => {
  const byLength = [...new Set(prefixes)].toSorted((a, b) => b.length - a.length)
  const names = new Set(Array.from(ddl.matchAll(/CONSTRAINT (\w+)/g), (match) => match[1] ?? ''))
  return [...names].flatMap((canonical) => {
    const prefix = byLength.find((candidate) => canonical.startsWith(`${candidate}_`))
    return prefix === undefined
      ? []
      : [{ canonical, scoped: `${tempTableName}_${canonical.slice(prefix.length + 1)}` }]
  })
}

/** What the live table's catalogue says of its columns. */
type LiveColumns = ReadonlyMap<string, { readonly isNullable: string }>

/**
 * Whether the live table accepts a record nobody wrote: `sovrium seed --remove`
 * takes the author off a record a sample account wrote, and the column stops
 * being required. A rebuild that required it again would refuse the copy.
 */
const acceptsNamelessAuthors = (table: Table, live: LiveColumns | undefined): boolean =>
  table.fields.some(
    ({ type, name }) => type === 'created-by' && live?.get(name)?.isNullable === 'YES'
  )

/**
 * The `CREATE TABLE` DDL for the scratch table a recreate copies into, and the
 * constraint names it borrowed.
 *
 * Identical to the DDL the create path would emit for this table, with two
 * textual re-scopings applied: the table name, and every table-prefixed inline
 * constraint name (see {@link scopeConstraintNames}). Driven by the SAME
 * {@link TableDdlOptions} the fresh-create path takes — a recreate that fed the
 * generator anything less would not reproduce the table the create path would
 * have built — written for the engine of the migration connection `inputs.tx`.
 */
export const buildTempTableDDL = (
  table: Table,
  physicalTableName: string,
  tempTableName: string,
  inputs: TableDdlOptions & {
    readonly tx: TransactionLike
    readonly existingColumns?: LiveColumns
  }
): { readonly ddl: string; readonly scopedConstraints: readonly ScopedConstraint[] } => {
  const generated = generateCreateTableSQL(table, {
    ...inputs,
    ...(acceptsNamelessAuthors(table, inputs.existingColumns) ? { hasAuthConfig: false } : {}),
    dialect: inputs.tx.dialect,
  }).replace(`CREATE TABLE IF NOT EXISTS ${physicalTableName}`, `CREATE TABLE ${tempTableName}`)
  // Defense-in-depth (the idempotent schema re-initialisation rule fix #2): building the temp table under the live
  // constraint names collides with the still-present live table's same-named
  // backing index; `finalizeTableRecreation` restores the names after the swap.
  const scopedConstraints = scopeConstraintNames(
    generated,
    [physicalTableName, sanitizeTableName(table.name)],
    tempTableName
  )
  const scopedBy = new Map(scopedConstraints.map(({ canonical, scoped }) => [canonical, scoped]))
  const scopedDdl = generated.replace(/CONSTRAINT (\w+)/g, (clause, name: string) => {
    const scoped = scopedBy.get(name)
    return scoped === undefined ? clause : `CONSTRAINT ${scoped}`
  })
  return {
    ddl: pointSelfReferencesAtScratch(scopedDdl, physicalTableName, tempTableName, inputs.tx),
    scopedConstraints,
  }
}

/**
 * The scratch table's DDL with every foreign key to the live table pointed at
 * the scratch table itself, on PostgreSQL.
 *
 * A table that links to itself (a manager, a parent item) declares a foreign
 * key to its own relation. Built as is, the scratch table's key would name
 * the LIVE table, and the `DROP TABLE … CASCADE` that retires it drops that key
 * with it: the link would be lost and the rename of its scoped name would
 * fail. Pointed at the scratch table, the key follows the rename as the table
 * does, under its canonical name and with its `ON DELETE` rule. The copy is one
 * `INSERT … SELECT`, checked at the end of the statement, so a row may name a
 * parent copied after it. SQLite resolves a reference by NAME, so its
 * `REFERENCES <table>` already names the rebuilt table once the scratch one is
 * renamed, and is left as it is.
 */
const pointSelfReferencesAtScratch = (
  ddl: string,
  physicalTableName: string,
  tempTableName: string,
  tx: TransactionLike
): string =>
  tx.dialect === 'sqlite'
    ? ddl
    : ddl.replaceAll(
        `REFERENCES ${quoteSqlIdentifier(physicalTableName)}(`,
        `REFERENCES ${tempTableName}(`
      )
