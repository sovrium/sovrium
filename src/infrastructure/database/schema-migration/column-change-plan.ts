/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which columns of an existing table are renamed, added and dropped, and the
 * refusals that decision can raise: an ambiguous rename, a drop of a column
 * some record fills, a translatable field collapsed to one language.
 *
 * One plan for every road a start can take: the column-level ALTERs
 * (`migration-statements.ts`), a rebuild of the table (`rebuild-table.ts`) and
 * the dry run ask the same functions, so an edit is carried or refused alike
 * whether or not the table is also rebuilt.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { translatableCollapseRefusal } from '@/domain/models/app/tables/translatable-field-service'
import { columnRemovalRefusal } from './column-change-refusals'
import { findColumnsToAdd, findColumnsToDrop, type ExistingColumnInfo } from './column-detection'
import { leavingReasonOf, type LeavingContext, type LeavingReason } from './leaving-columns'
import { organizationColumnLeft, withoutOrganizationColumn } from './organization-column'
import { detectAmbiguousFieldRenames, detectFieldRenames } from './rename-detection'
import { findPreviousTable, findPreviousTableDefinition } from './table-definition-drift'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

type Field = Fields[number]

/** The tables the last migration recorded. */
type PreviousSchema = { readonly tables: readonly object[] }

/** What the column changes of one table are read from. */
export interface ColumnChangeInputs {
  readonly table: Table
  readonly existingColumns: ReadonlyMap<string, ExistingColumnInfo>
  /** The engine, which says whether a view can stand over a column named like a count. */
  readonly dialect?: DatabaseDialect
  /** The relation the statements alter: `<name>_base` for a view-backed table. */
  readonly physicalTableName: string
  readonly previousSchema?: PreviousSchema | undefined
  /** Every table the config declares, by name: finds a renamed table's last definition. */
  readonly tablePrimaryKeyTypes?: ReadonlyMap<string, unknown>
  /**
   * The table is rebuilt from its definition, so every live column the
   * definition does not store goes, one an earlier version left behind included.
   */
  readonly rebuilds?: boolean
  /**
   * No edit reaches this table: a filled column no field claims stays where it
   * is, since nobody asked for it to go.
   */
  readonly untouched?: boolean
  /**
   * The columns whose formula a stored field takes the place of, and which hold
   * only what that formula works out (`formula-results.ts`), read before
   * anything was altered.
   */
  readonly workedOut?: ReadonlySet<string> | undefined
}

/** The column changes of one table; renames are excluded from the adds and the drops. */
export interface ColumnChanges {
  readonly renameStatements: readonly string[]
  readonly fieldRenames: ReadonlyMap<string, string>
  readonly columnsToAdd: readonly Field[]
  readonly columnsToDrop: readonly string[]
  /** Why each of the drops leaves. */
  readonly leaving: ReadonlyMap<string, LeavingReason>
}

/** {@link ColumnChanges}, less the drops nobody asked for. */
export interface JudgedColumnChanges extends ColumnChanges {
  /** The filled columns no field claims, left as they are. */
  readonly kept: readonly string[]
}

/**
 * Whether the automatic `id` column must be preserved (no explicit `id` field and no
 * custom primary key), and the composite primary-key fields.
 */
export const computeIdProtection = (
  table: Table
): { readonly shouldProtectIdColumn: boolean; readonly primaryKeyFields: readonly string[] } => {
  const primaryKeyFields =
    table.primaryKey?.type === 'composite' ? (table.primaryKey.fields ?? []) : []
  const hasIdField = table.fields.some((field) => field.name === 'id')
  const shouldProtectIdColumn = !hasIdField && !(table.primaryKey && primaryKeyFields.length > 0)
  return { shouldProtectIdColumn, primaryKeyFields }
}

/**
 * The definition the last migration recorded for `table`, each renamed field
 * under its NEW name: what a comparison by name must read, so that a renamed
 * field is compared with itself instead of with nothing.
 */
export const previousTableUnderNewNames = (
  table: Table,
  previousSchema: PreviousSchema | undefined,
  declared?: ReadonlyMap<string, unknown>
): object | undefined => {
  const previous =
    declared === undefined
      ? findPreviousTable(table.name, previousSchema)
      : findPreviousTableDefinition(table, declared, previousSchema)
  const fields = (previous as { readonly fields?: unknown } | undefined)?.fields
  if (previous === undefined || !Array.isArray(fields)) return previous
  const renames = detectFieldRenames(table.name, table.fields, previousSchema)
  if (renames.size === 0) return previous
  return {
    ...previous,
    fields: (fields as readonly Field[]).map((field) => {
      const name = renames.get(field.name)
      return name === undefined ? field : { ...field, name }
    }),
  }
}

/** The fields the last migration recorded for the table, as it recorded them. */
export const recordedFieldsOf = (
  inputs: Pick<ColumnChangeInputs, 'table' | 'previousSchema' | 'tablePrimaryKeyTypes'>
): readonly Field[] | undefined => {
  const { table, previousSchema, tablePrimaryKeyTypes } = inputs
  const previous =
    tablePrimaryKeyTypes === undefined
      ? findPreviousTable(table.name, previousSchema)
      : findPreviousTableDefinition(table, tablePrimaryKeyTypes, previousSchema)
  const fields = (previous as { readonly fields?: unknown } | undefined)?.fields
  return Array.isArray(fields) ? (fields as readonly Field[]) : undefined
}

/** What the reason of each leaving column is read from. */
const leavingContextOf = (inputs: ColumnChangeInputs): LeavingContext => {
  const { table, previousSchema, tablePrimaryKeyTypes } = inputs
  const previous = previousTableUnderNewNames(table, previousSchema, tablePrimaryKeyTypes)
  const recorded = (previous as { readonly fields?: unknown } | undefined)?.fields
  return {
    now: table.fields,
    before: Array.isArray(recorded) ? (recorded as readonly Field[]) : undefined,
    tableRenamed:
      previous !== undefined && findPreviousTable(table.name, previousSchema) === undefined,
    engineColumnsLeft: organizationColumnLeft(table, previous),
  }
}

/**
 * The live columns still named after a field that no longer owns them. A field
 * that starts or stops being worked out is another field: its column goes, and
 * a stored one is added empty. A column an earlier version left behind under a
 * worked-out field stays where it is, until a rebuild would take it away or a
 * worked-out field needs a column of that name.
 */
const columnsTheirFieldLeft = (
  { table, existingColumns, rebuilds }: ColumnChangeInputs,
  context: LeavingContext
): ReadonlySet<string> =>
  new Set(
    table.fields
      .map((field) => field.name)
      .filter((name) => {
        if (!existingColumns.has(name)) return false
        const reason = leavingReasonOf(name, context)
        if (reason?.kind === 'left-behind') return reason.takenOver === true || rebuilds === true
        return reason !== undefined
      })
  )

/**
 * Whether `column` stays in the table beside the count of its name. A count has
 * no column in any config, so the drop planner takes each one named like it for
 * a column to drop. On SQLite the table's view shows the count beside it, as it
 * shows a lookup or a rollup, and the column stays like theirs. PostgreSQL
 * refuses a view that gives a name twice, so there the column goes.
 */
const staysUnderItsCount = (
  { dialect }: ColumnChangeInputs,
  column: string,
  context: LeavingContext
): boolean => dialect === 'sqlite' && leavingReasonOf(column, context)?.kind === 'left-behind'

/**
 * `existingColumns` less those whose field became another field under the same
 * name: what a check of the ADDED fields reads, since such a field starts empty.
 */
export const columnsStillTheirFields = <T>(
  existingColumns: ReadonlyMap<string, T>,
  inputs: Pick<ColumnChangeInputs, 'table' | 'previousSchema' | 'tablePrimaryKeyTypes'>
): ReadonlyMap<string, T> => {
  const context = leavingContextOf({
    ...inputs,
    existingColumns: new Map(),
    physicalTableName: inputs.table.name,
  })
  return new Map(
    [...existingColumns].filter(([name]) => leavingReasonOf(name, context)?.kind !== 'replaced')
  )
}

/** One `RENAME COLUMN` per `old → new` field rename, on the relation that holds the rows. */
export const columnRenameStatements = (
  physicalTableName: string,
  fieldRenames: ReadonlyMap<string, string>
): readonly string[] =>
  [...fieldRenames].map(
    ([oldName, newName]) =>
      `ALTER TABLE ${physicalTableName} RENAME COLUMN ${quoteSqlIdentifier(oldName)} TO ${quoteSqlIdentifier(newName)}`
  )

/**
 * Resolve which columns are renamed, added and dropped for one table. Renames
 * are resolved FIRST and their names excluded from the add/drop sets: a renamed
 * column must move, not be dropped and re-created empty.
 */
export const planColumnChanges = (inputs: ColumnChangeInputs): ColumnChanges => {
  const { table, existingColumns, physicalTableName, previousSchema } = inputs
  const fieldRenames = detectFieldRenames(table.name, table.fields, previousSchema)
  const renamedNewNames = new Set(fieldRenames.values())
  const context = leavingContextOf(inputs)
  const left = columnsTheirFieldLeft(inputs, context)
  const owned = new Map([...existingColumns].filter(([name]) => !left.has(name)))
  const columnsToDrop = withoutOrganizationColumn(
    table,
    findColumnsToDrop(
      existingColumns,
      // A column its field left belongs to no field any more.
      new Map(
        table.fields.filter((field) => !left.has(field.name)).map((field) => [field.name, field])
      ),
      computeIdProtection(table).shouldProtectIdColumn,
      new Set(fieldRenames.keys())
    )
  ).filter((column) => left.has(column) || !staysUnderItsCount(inputs, column, context))
  return {
    renameStatements: columnRenameStatements(physicalTableName, fieldRenames),
    fieldRenames,
    columnsToAdd: findColumnsToAdd(table, owned, renamedNewNames),
    columnsToDrop,
    leaving: new Map(
      columnsToDrop.map((column) => [
        column,
        leavingReasonOf(column, context) ?? { kind: 'removed' },
      ])
    ),
  }
}

/**
 * The drops that would lose a value nobody allowed the table to lose: those of
 * a column some record fills, less a value the table works out again.
 *
 * @param emptyColumns - columns no record holds a value in (`findEmptyColumnDrops`).
 */
export const unallowedDrops = (
  table: Table,
  changes: ColumnChanges,
  emptyColumns?: ReadonlySet<string>
): ReadonlyMap<string, LeavingReason> =>
  table.allowDestructive === true
    ? new Map()
    : new Map(
        [...changes.leaving].filter(
          ([column, reason]) => emptyColumns?.has(column) !== true && reason.kind !== 'recomputed'
        )
      )

/**
 * Refuse a migration whose field renames form a cycle — two fields of one table
 * exchanging names in a single edit. Nothing in the config says which column
 * each name belongs to, either guess relabels a populated column, and the
 * driver's own error on the half-applied rename gives the author nothing to act on.
 */
const validateFieldRenameAmbiguity = (table: Table, previousSchema?: PreviousSchema): void => {
  const ambiguous = detectAmbiguousFieldRenames(table.name, table.fields, previousSchema)
  if (ambiguous.length > 0) {
    const fields = [...ambiguous].toSorted().join(', ')
    throw new Error(
      `Ambiguous field rename detected in table '${table.name}': fields [${fields}] exchange ` +
        `names in a single config change, so Sovrium cannot tell which column each name should ` +
        `follow and refuses to guess. Rename them one at a time — deploy an intermediate name ` +
        `first, then the final one — or give the fields ids that stay attached to the same data.`
    )
  }
}

/** Refuse a translatable field collapsed to one language, unless the table allows it. */
const validateTranslatableCollapse = (inputs: ColumnChangeInputs): void => {
  const { table, previousSchema, tablePrimaryKeyTypes } = inputs
  const previous = previousTableUnderNewNames(table, previousSchema, tablePrimaryKeyTypes)
  const collapse = translatableCollapseRefusal(table, previous)
  if (collapse !== undefined) throw new Error(collapse)
}

/**
 * {@link planColumnChanges}, refused by throwing when the edit is ambiguous or
 * would lose a value nobody allowed it to lose.
 *
 * @param emptyColumns - columns no record holds a value in (`findEmptyColumnDrops`).
 */
export const judgeColumnChanges = (
  inputs: ColumnChangeInputs,
  emptyColumns?: ReadonlySet<string>
): JudgedColumnChanges => {
  const { table, untouched } = inputs
  validateFieldRenameAmbiguity(table, inputs.previousSchema)
  const changes = planColumnChanges(inputs)
  validateTranslatableCollapse(inputs)
  const unallowed = [...unallowedDrops(table, changes, emptyColumns)]
  const stays = ([, reason]: (typeof unallowed)[number]): boolean =>
    untouched === true && reason.kind === 'unclaimed'
  const refusal = columnRemovalRefusal(
    table.name,
    new Map(unallowed.filter((entry) => !stays(entry)))
  )
  if (refusal !== undefined) throw new Error(refusal)
  const kept = unallowed.filter(stays).map(([column]) => column)
  return {
    ...changes,
    columnsToDrop: changes.columnsToDrop.filter((column) => !kept.includes(column)),
    kept,
  }
}
