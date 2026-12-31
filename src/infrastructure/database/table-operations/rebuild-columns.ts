/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The columns a table rebuild copies from, as a type only a settled edit can
 * produce.
 *
 * A rebuild creates the table anew, copies the columns the two tables share BY
 * NAME, and drops the original. Handed the live columns as they stand, it
 * leaves a renamed field empty and lets a removed one go without a question.
 * So it does not accept a plain column map: only {@link RebuildColumns}, made
 * where the renames were applied and the removals judged (`rebuild-table.ts`),
 * or by a step that runs after the whole migration, when none is left to do.
 * `rebuild-call-sites.test.ts` holds who may make one.
 */

import type { ExistingColumnInfo } from '../schema-migration/column-detection'

/** The live columns of one table, by name. */
export type LiveColumns = ReadonlyMap<string, ExistingColumnInfo>

declare const settled: unique symbol

/** Live columns whose renames are applied and whose removals were judged. */
export interface RebuildColumns {
  readonly [settled]: true
  /** Every live column, under the name it has when the copy runs. */
  readonly live: LiveColumns
  /** The columns the edit removes: never copied, even onto a field of the same name. */
  readonly removed: ReadonlySet<string>
  /** The fields whose last definition was translatable: their values are maps by language. */
  readonly translatableBefore: ReadonlySet<string>
}

/** The columns of a table whose edit is settled: made by `rebuild-table.ts` alone. */
export const settledColumns = (
  columns: Pick<RebuildColumns, 'live' | 'removed' | 'translatableBefore'>
): RebuildColumns => columns as RebuildColumns

/**
 * The columns of a table the whole migration has already gone through, for a
 * repair that rebuilds it afterwards: every rename has run and every removal
 * was refused or done, so what is live is what the config declares.
 */
export const columnsAfterWholeMigration = (live: LiveColumns): RebuildColumns =>
  settledColumns({ live, removed: new Set(), translatableBefore: new Set() })
