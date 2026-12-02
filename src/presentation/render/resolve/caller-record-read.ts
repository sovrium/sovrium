/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readOutsideRecordFor, readsOutside } from './outside-rows-guard'
import { judgedRead, narrowTo } from './record-disabled-controls'
import { gateRecordForCaller, readRowsForCaller } from './record-read-gate'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

type RecordRow = Readonly<Record<string, unknown>>

/**
 * ONE live record of a declared table, read for one visitor and gated
 * ({@link gateRecordForCaller}), then narrowed to `fields` when it lists any:
 *
 *  - `at` — the row whose `field` holds `value` (a route parameter); a trashed
 *    row answers as missing, as on the records API;
 *  - `'first-readable'` — the first row the visitor may read, for a
 *    single-record binding with no route parameter: a row hidden from her is
 *    skipped rather than answered as missing.
 *
 * `undefined` when there is no such row for this visitor. The row is read
 * whole and narrowed only after the gates have read it: a row-level rule reads
 * a column (`manager_id`, say) the binding need not list.
 */
export async function readRecordForCaller(input: {
  readonly app: App
  readonly tableName: string
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  readonly at: { readonly field: string; readonly value: string } | 'first-readable'
  readonly fields?: readonly string[] | undefined
}): Promise<RecordRow | undefined> {
  const { at, db, tableName, fields } = input
  if (at !== 'first-readable' && readsOutside(input)) return readOutsideRecordFor({ ...input, at })
  if (at === 'first-readable') {
    const { rows } = await readRowsForCaller({
      ...input,
      query: { pageSize: 1, page: 1, ...(fields !== undefined ? { fields } : {}) },
    })
    return rows[0]
  }
  const record = await db.fetchSingleRecord(tableName, at.field, at.value, {
    liveOnly: true,
  })
  if (record === undefined) return undefined
  const gated = await gateRecordForCaller({ ...input, record })
  const { kept } = judgedRead(input.app, tableName, { fields }) // keeps the `id` a press names
  return gated === undefined ? undefined : narrowTo(gated, kept)
}
