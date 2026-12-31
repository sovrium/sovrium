/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  getBaseTableName,
  getPhysicalTableName,
} from '@/infrastructure/database/lookup/lookup-view-generators'
import {
  executeSQL,
  executeSQLStatements,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import {
  isEngineFunctionNamedAfter,
  readTableTriggers,
  triggerDropStatements,
} from '../table-operations/postgres-engine-triggers'
import { isEngineTriggerNamedAfter } from '../table-operations/sqlite-hand-made-objects'
import { retireStrandedIndexes } from './renamed-relation-indexes'
import type { Table } from '@/domain/models/app/tables'

/**
 * The engine triggers a SQLite `ALTER TABLE <from> RENAME TO <to>` carried onto
 * `<to>` that must go.
 *
 * Every read-write connection pins `legacy_alter_table` ON (`applySqlitePragmas`,
 * whatever the platform's default): a rename re-attaches every trigger of the
 * table to the new name but leaves its BODY alone. The engine's
 * `updated_at` trigger, for one, runs `UPDATE <from> … WHERE rowid = NEW.rowid`;
 * once `<from>` is gone — or has become the table's lookup VIEW — the first
 * statement that fires or merely compiles it fails. The engine names those
 * triggers after the relation they were written for, so the ones named after
 * `<from>` are exactly the stale ones; the table's feature step writes them
 * again for `<to>` in the same migration.
 *
 * Left alone: the command-search `fts__…` triggers (keyed on the config name,
 * their bodies address the search table, still valid) and every trigger an
 * operator made by hand.
 */
export const staleRenamedTriggerNames = (
  triggerNames: readonly string[],
  from: string
): readonly string[] => triggerNames.filter((name) => isEngineTriggerNamedAfter(name, from))

/**
 * Drop the engine triggers a topology rename `<from>` → `<to>` left on `<to>`
 * still addressing `<from>` (see {@link staleRenamedTriggerNames}). SQLite
 * only, where one would break the next step: on both engines
 * {@link retireObjectsUnderFormerName} then takes away what is left.
 */
export const dropStaleRenamedTriggers = (
  tx: TransactionLike,
  rename: { readonly from: string; readonly to: string }
): Effect.Effect<void, SQLExecutionError> =>
  tx.dialect === 'sqlite'
    ? executeSQL(
        tx,
        `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = $1 ORDER BY rowid`,
        [rename.to]
      ).pipe(
        Effect.map((rows) =>
          staleRenamedTriggerNames(
            (rows as readonly { readonly name?: unknown }[])
              .map((row) => row.name)
              .filter((name): name is string => typeof name === 'string'),
            rename.from
          )
        ),
        Effect.flatMap((names) =>
          executeSQLStatements(
            tx,
            names.map((name) => `DROP TRIGGER IF EXISTS ${quoteSqlIdentifier(name)}`)
          )
        )
      )
    : Effect.void

/**
 * Run one Step 5.5 topology step: its statements, then — when it renamed the
 * table's relation — {@link dropStaleRenamedTriggers}, so no engine trigger is
 * left addressing a relation that is gone or has become the lookup view. The
 * table's feature step writes those triggers again for the new physical name.
 */
export const runViewTopologyStep = (
  tx: TransactionLike,
  step: {
    readonly statements: readonly string[]
    readonly rename?: { readonly from: string; readonly to: string }
  }
): Effect.Effect<void, SQLExecutionError> =>
  executeSQLStatements(tx, step.statements).pipe(
    Effect.andThen(
      step.rename === undefined ? Effect.void : dropStaleRenamedTriggers(tx, step.rename)
    )
  )

/**
 * The two names a table's rows can live under: `physical`, the relation that
 * holds them for the config as it stands (`<name>_base` behind a lookup view,
 * `<name>` otherwise), and `other`, the one a topology rename moves them from.
 */
export const relationNamesOf = (
  table: Table
): { readonly physical: string; readonly other: string } => {
  const name = sanitizeTableName(table.name)
  const physical = getPhysicalTableName(table)
  return { physical, other: physical === name ? getBaseTableName(name) : name }
}

/**
 * The engine triggers on `physical` still written for `other` — what a
 * topology rename left behind (see {@link staleRenamedTriggerNames}). A name matching both is read as
 * written for the LONGER one: `a_trigger_activities_base_…` is named after
 * `activities_base`, not `activities`.
 */
export const strandedTriggerNames = (
  triggerNames: readonly string[],
  relations: { readonly physical: string; readonly other: string }
): readonly string[] =>
  triggerNames.filter(
    (name) =>
      isEngineTriggerNamedAfter(name, relations.other) &&
      !(
        relations.physical.length > relations.other.length &&
        isEngineTriggerNamedAfter(name, relations.physical)
      )
  )

/** The catalog read listing the triggers SQLite holds on the relation bound to `$1`. */
export const SQLITE_TRIGGER_NAMES_SQL = `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = $1 ORDER BY rowid`

/** The `name` column of a catalog read, strings only. */
export const triggerNamesOf = (rows: unknown): readonly string[] =>
  (rows as readonly { readonly name?: unknown }[])
    .map((row) => row.name)
    .filter((name): name is string => typeof name === 'string')

/** The statements that drop the engine triggers of `table` still written for its other name. */
const strandedTriggerDrops = (
  tx: TransactionLike,
  table: Table
): Effect.Effect<readonly string[], SQLExecutionError> => {
  const relations = relationNamesOf(table)
  const { physical, other } = relations
  if (tx.dialect === 'sqlite')
    return executeSQL(tx, SQLITE_TRIGGER_NAMES_SQL, [physical]).pipe(
      Effect.map((rows) =>
        strandedTriggerNames(triggerNamesOf(rows), relations).map(
          (name) => `DROP TRIGGER IF EXISTS ${quoteSqlIdentifier(name)}`
        )
      )
    )
  return readTableTriggers(tx, physical).pipe(
    Effect.map((triggers) => {
      const stranded = new Set(
        strandedTriggerNames(
          triggers.map((trigger) => trigger.name),
          relations
        )
      )
      return triggerDropStatements({
        relation: physical,
        triggers,
        leaving: triggers.filter(
          (trigger) =>
            stranded.has(trigger.name) && isEngineFunctionNamedAfter(trigger.function, other)
        ),
        names: [other],
      })
    })
  )
}

/**
 * Take away, for every table, the engine triggers and indexes still named after
 * the relation its rows moved from: `<name>` when they are in `<name>_base` now,
 * and the reverse. Runs after the topology renames, so it settles those of this
 * migration and any an earlier version left. Each table's own migration, later
 * in the same transaction, writes what the config declares under today's name.
 *
 * Left alone, a trigger ({@link strandedTriggerNames}) fails the first write of
 * the table on SQLite (`no such table`, or `no such column: rowid` once the old
 * name is the lookup view), and on PostgreSQL wherever its function names the
 * relation, as the one counting the links of a `maxPerTarget` does; an index
 * goes on refusing a value shared by two records after its field stops being
 * unique ({@link retireStrandedIndexes}).
 *
 * The checksum fast path declines while SQLite holds such a trigger, so an
 * upgrade with the config unchanged reaches this there.
 */
export const retireObjectsUnderFormerName = (
  tx: TransactionLike,
  tables: readonly Table[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    tables,
    (table) =>
      Effect.gen(function* () {
        yield* executeSQLStatements(tx, yield* strandedTriggerDrops(tx, table))
        yield* retireStrandedIndexes(tx, table, relationNamesOf(table))
      }),
    { discard: true }
  )
