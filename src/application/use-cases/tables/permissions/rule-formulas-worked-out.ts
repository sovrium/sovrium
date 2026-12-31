/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { DatabaseError } from '@/domain/errors'
import {
  formulaAskOf,
  withFormulas,
  type FormulaWrite,
} from '@/domain/models/app/tables/rule-formulas-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/**
 * `writes` with the formulas the table's rules read, worked out by the database
 * on the row each one leaves. Asks it nothing when no rule reads a formula.
 */
export const withFormulasWorkedOut = <W extends FormulaWrite>(
  input: { readonly app: App; readonly tableName: string; readonly userId: string },
  writes: readonly W[]
): Effect.Effect<readonly W[], DatabaseError, DataSourceRepository | OrganizationBoundary> => {
  const { app, tableName, userId } = input
  const table = findTableByName(app.tables, tableName)
  const ask = formulaAskOf(table, writes, userId)
  if (ask === undefined) return Effect.succeed(writes)
  return DataSourceRepository.pipe(
    Effect.flatMap((repo) => repo.workOutFormulas(ask)),
    Effect.map((worked) => withFormulas(table, writes, worked)),
    Effect.mapError(
      ({ cause }) => new DatabaseError('Failed to work out a formula a business rule reads', cause)
    ),
    Effect.withSpan('tables.work-out-rule-formulas', { attributes: { tableName } })
  )
}
