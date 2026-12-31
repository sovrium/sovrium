/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { catchActiveStatements, explainTargets, type ExplainTarget } from './_load-explain'
import { loadShape } from './_load-run'

/**
 * Load shape `load-computed-sort`: the sorts on the grid's count and rollup
 * columns, alone. Report-only.
 *
 * WHY. Of the 28 sorts `load-people` asks, those on a count (`entry_count`,
 * `billable_count`) or a rollup (`total_hours`, `total_cost`) can take seconds each at
 * 100,000 rows on PostgreSQL and dominate the burst: a burst figure cannot say whether
 * the queue or the sort is slow. Here each of them is asked alone, from a quiet server
 * under the load gate, twice: the first ask is computed (`sort-<field>-<direction>`),
 * the second may be kept (`…-repeat`). Rows per ask: status, wall, statements, rows,
 * the server's handler and database time (`measureApiCall`).
 *
 * **The plan, once** per engine and size: the statement the engine sent for
 * the first count sort, caught in flight on PostgreSQL (`catchActiveStatements`),
 * and the plans of a hand-written statement of the same shape for one count
 * and one rollup sort (`explain-*` rows; the text in
 * `explain-load-computed-sort-<engine>-<size>.txt` beside the rows).
 */

const SCALES: readonly number[] = [10_000, 100_000]
const COMPUTED_SORT_FIELDS = ['entry_count', 'billable_count', 'total_hours', 'total_cost'] as const
const DIRECTIONS = ['asc', 'desc'] as const

loadShape(
  'load-computed-sort',
  {},
  async ({ fixtures, dialect, scale, api, measure, record }) => {
    const { createAuthenticatedAdmin, executeQuery } = fixtures
    await createAuthenticatedAdmin()
    const label = `load-computed-sort-${dialect}-${scale}`
    let caught = false
    for (const field of COMPUTED_SORT_FIELDS) {
      for (const direction of DIRECTIONS) {
        const path = `/api/tables/projects/records?limit=50&sort=${field}:${direction}`
        await measure(`sort-${field}-${direction}`, () => {
          const call = api.get(path)
          if (dialect === 'postgres' && !caught) {
            caught = true
            void catchActiveStatements(executeQuery, label, `sort-${field}-${direction}`, call)
          }
          return call
        })
        await measure(`sort-${field}-${direction}`, () => api.get(path), '-repeat')
      }
    }
    const live = 'WHERE deleted_at IS NULL'
    const targets: readonly ExplainTarget[] = [
      {
        name: 'sort-count-50',
        sql: `SELECT * FROM projects ${live} ORDER BY entry_count DESC LIMIT 50`,
      },
      {
        name: 'sort-rollup-50',
        sql: `SELECT * FROM projects ${live} ORDER BY total_hours DESC LIMIT 50`,
      },
    ]
    await explainTargets({ query: executeQuery, dialect, label, targets, record })
  },
  { scales: SCALES }
)
