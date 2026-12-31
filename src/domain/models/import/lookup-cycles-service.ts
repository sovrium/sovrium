/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sovrium refuses two tables whose computed fields read each other through
 * their links. A source may hold such a pair: the field of the LATER table
 * keeps its last values instead, and the report says why.
 */

import { findLookupCycle } from '@/domain/models/app/tables/lookup-cycle-validation'
import { keptValues, type BaseIndex } from './field-decision-service'
import type { Decided } from './table-report-service'

/** The tables as the lookup-cycle rule reads them. */
const cycleShape = (decided: readonly Decided[]) =>
  decided.map((one) => ({
    name: one.name,
    fields: one.rows.map((row) => ({
      name: row.name,
      type: row.decision.type,
      ...(typeof row.decision.settings['relationshipField'] === 'string'
        ? { relationshipField: row.decision.settings['relationshipField'] }
        : {}),
      ...(typeof row.decision.settings['relatedField'] === 'string'
        ? { relatedField: row.decision.settings['relatedField'] }
        : {}),
      ...(row.decision.settings['filters'] === undefined
        ? {}
        : { filters: row.decision.settings['filters'] }),
      ...(row.decision.relatedTable === undefined
        ? {}
        : { relatedTable: row.decision.relatedTable }),
    })),
  }))

const CYCLE_REASON =
  'Sovrium refuses two tables whose computed fields read each other through their links; this one keeps its last values.'

/**
 * Break every lookup cycle: the computed field of the latest table in the cycle
 * keeps its last values instead, until no cycle is left.
 */
export const breakCycles = (index: BaseIndex, decided: readonly Decided[]): readonly Decided[] => {
  const cycle = findLookupCycle(cycleShape(decided))
  if (cycle === undefined) return decided
  const order = decided.map((one) => one.name)
  const last = cycle.toSorted((a, b) => order.indexOf(b.table) - order.indexOf(a.table))[0]
  return breakCycles(
    index,
    decided.map((one) =>
      one.name !== last?.table
        ? one
        : {
            ...one,
            rows: one.rows.map((row) =>
              row.name === last.field
                ? {
                    ...row,
                    decision: keptValues(
                      { index, table: one.table, field: row.field },
                      CYCLE_REASON
                    ),
                  }
                : row
            ),
          }
    )
  )
}
