/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  disabledControlIds,
  hiddenControlIds,
  tableControls,
  type RecordControl,
} from '@/domain/models/app/pages/record-control-service'
import { writeOnlyBlock } from '@/domain/models/app/tables/field-read-filter-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { cellColorsBlock } from './cell-colors-block'
import { locksBlock } from './locks-block'
import type { App } from '@/domain/models/app'

/** The `_disabled` ids, left out when none, as released. */
const disabledOf = (
  controls: readonly RecordControl[],
  record: Readonly<Record<string, unknown>>
): { readonly _disabled?: readonly string[] } => {
  const ids = disabledControlIds(controls, record)
  return ids.length === 0 ? {} : { _disabled: ids }
}

/**
 * The verdict blocks a records-API answer carries beside `fields`, as a spread,
 * for a table with judged controls (`tableControls`): `_disabled`, the controls
 * disabled on this record, judged on the STORED row, a column the caller may
 * not read included; and `_hidden`, the controls not offered to her, judged on
 * the record AS SHE READS IT (`readable`), where a condition naming a field she
 * may not read hides its control. Only ids reach the answer, never the values.
 * `_hidden` is always sent, empty when nothing is hidden, so a page can tell
 * "nothing hidden" from "never computed"; `_disabled` keeps its released form,
 * left out when no control is disabled (a released criterion reads its absence
 * as "none"). A table with no judged control sends neither.
 *
 * Both rows arrive as the driver answered them, so each is read through the
 * `table`'s field types first ({@link readStoredValues}): a ticked box is `1` on
 * SQLite and `true` on PostgreSQL, and a condition on it holds on both.
 */
export const disabledControlsBlock = (
  controls: readonly RecordControl[],
  table: NonNullable<App['tables']>[number] | undefined,
  record: Readonly<Record<string, unknown>>,
  readable: Readonly<Record<string, unknown>>
): { readonly _disabled?: readonly string[]; readonly _hidden?: readonly string[] } =>
  controls.length === 0
    ? {}
    : {
        ...disabledOf(controls, readStoredValues(table, record)),
        _hidden: hiddenControlIds(controls, readStoredValues(table, readable)),
      }

/**
 * The blocks a records-API answer judges on the STORED row — `_writeOnly`
 * ({@link writeOnlyBlock}), `_disabled`, `_locks` ({@link locksBlock}) and
 * `_cellColors` ({@link cellColorsBlock}) — as one spread.
 */
export const storedRowBlocks = (
  input: Parameters<typeof writeOnlyBlock>[0] &
    Parameters<typeof locksBlock>[0] & {
      /** The record as its reader reads it, which `_hidden` is judged on. */
      readonly readable: Readonly<Record<string, unknown>>
    }
): ReturnType<typeof writeOnlyBlock> &
  ReturnType<typeof disabledControlsBlock> &
  ReturnType<typeof locksBlock> &
  ReturnType<typeof cellColorsBlock> => ({
  ...writeOnlyBlock(input),
  ...locksBlock(input),
  ...cellColorsBlock(input),
  ...(input.app === undefined
    ? {}
    : disabledControlsBlock(
        tableControls(input.app, input.tableName),
        findTableByName(input.app.tables, input.tableName),
        input.record,
        input.readable
      )),
})
