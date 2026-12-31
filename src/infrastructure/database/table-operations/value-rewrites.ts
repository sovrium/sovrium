/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a migration writes in the columns of the rows already there: the values a
 * change of kind or of choices rewrites (`value-change-plan.ts`) and the dates
 * an added "added on" or "changed on" field starts from.
 *
 * Judged with the rest of the table's structure (`structure-plan.ts`), so the
 * dry run says what the start does. {@link planValueRewrites} only reads;
 * {@link prepareRewrites} is the start's, once nothing was refused.
 */

import { Effect } from 'effect'
import { columnsStillTheirFields } from '../schema-migration/column-change-plan'
import { addedRecordDates, recordDateCopies } from './added-record-dates'
import {
  convertsInPlace,
  needsRebuild,
  prepareValueCopies,
  type ColumnCopies,
} from './value-change-copies'
import {
  changedFields,
  planValueChanges,
  type FieldValueChange,
  type ValueChangeInputs,
} from './value-change-plan'
import type { SQLExecutionError, TransactionLike } from '../sql/sql-execution'

/** What the migration writes in one table's rows, what it loses, and why it must stop. */
export interface ValueRewrites {
  readonly changes: readonly FieldValueChange[]
  /** The date fields being added, each with the column of the row it starts from. */
  readonly dates: ReadonlyMap<string, string>
  /** The fields whose stored values were judged: no other pre-flight reads them again. */
  readonly settled: ReadonlySet<string>
  /** The values that go, in words. */
  readonly losses: readonly string[]
  readonly refusals: readonly string[]
  /** Whether only a rebuild can write them. */
  readonly isRebuild: boolean
}

export const NO_REWRITES: ValueRewrites = {
  changes: [],
  dates: new Map(),
  settled: new Set(),
  losses: [],
  refusals: [],
  isRebuild: false,
}

/**
 * Whether the edit changes values in a way that may copy the table: read from
 * the two definitions alone, before any record is.
 */
export const mayCopyForValues = (inputs: ValueChangeInputs): boolean =>
  changedFields(inputs).some((changed) => !convertsInPlace(changed))

/** Read what the migration writes in the rows of one table. */
export const planValueRewrites = (
  inputs: ValueChangeInputs
): Effect.Effect<ValueRewrites, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, existingColumns } = inputs
    const { changes, losses, refusals } = yield* planValueChanges(inputs)
    // A date that takes the place of a formula of its name is an added one.
    const own = columnsStillTheirFields(existingColumns, inputs)
    const dates = addedRecordDates({ ...inputs, existingColumns: own })
    return {
      changes,
      dates,
      settled: new Set(changes.map(({ field }) => field.name)),
      losses,
      refusals,
      isRebuild:
        changes.some((planned) => needsRebuild(tx, planned)) ||
        (tx.dialect === 'sqlite' && dates.size > 0),
    }
  })

/** Record the values that change, and answer how a rebuild fills each column concerned. */
export const prepareRewrites = (
  tx: TransactionLike,
  { changes, dates }: ValueRewrites
): Effect.Effect<ColumnCopies, SQLExecutionError> =>
  prepareValueCopies({ tx, changes }).pipe(
    Effect.map((values) => new Map([...values, ...recordDateCopies(dates)]))
  )
