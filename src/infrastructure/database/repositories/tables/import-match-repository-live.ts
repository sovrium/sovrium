/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  ImportMatchDatabaseError,
  ImportMatchRepository,
} from '@/application/ports/repositories/tables/import-match-repository'
import { toFiniteCount } from '@/domain/kernel/sql/count-coercion'
import {
  PER_VALUE_RANK_COLUMN,
  PER_VALUE_TOTAL_COLUMN,
} from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  importMatchQuery,
  MATCH_KEY_PREFIX,
} from '@/infrastructure/database/table-queries/query-helpers/import-match-query'
import {
  layerWithinOrganization,
  tenantRelation,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'

const wrap = makeDbWrap((cause) => new ImportMatchDatabaseError({ cause }))

/** The columns the statement adds to a record's own. */
const isAdded = (column: string): boolean =>
  column === PER_VALUE_RANK_COLUMN ||
  column === PER_VALUE_TOTAL_COLUMN ||
  column.startsWith(MATCH_KEY_PREFIX)

const heldIn = (row: Readonly<Record<string, unknown>>): string =>
  JSON.stringify(Object.entries(row).filter(([column]) => column.startsWith(MATCH_KEY_PREFIX)))

/** The records an import's rows could be, over the Database service. */
export const ImportMatchRepositoryLive = layerWithinOrganization(ImportMatchRepository, {
  recordsHolding: (db, dialect) => (input) =>
    wrap(async () => {
      const relation = tenantRelation(dialect, input.tableName)
      const rows = await executeRawOn(dialect.kind, db, importMatchQuery(dialect, relation, input))
      return rows.map((row) => ({
        held: heldIn(row),
        total: toFiniteCount(row[PER_VALUE_TOTAL_COLUMN]),
        record: Object.fromEntries(Object.entries(row).filter(([column]) => !isAdded(column))),
      }))
    }),
})
