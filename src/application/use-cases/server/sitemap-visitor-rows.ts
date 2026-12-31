/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a table a crawler reads, who is a visitor not signed in: her
 * row-level read rule and the rows a grant admits her, and the linked records a
 * collection's filter may compare for her.
 */

import { buildSignedOutReader } from '@/application/use-cases/automations/build-guest-session'
import {
  countedRowsOf,
  uncountedTablesIn,
  withCountedRows,
} from '@/domain/models/app/tables/linked-presence-filter-service'
import {
  linkedIdsByRelatedTable,
  withReadableLinkedIds,
} from '@/domain/models/app/tables/linked-records-filter-service'
import { readerRowRule } from '@/domain/models/app/tables/reader-row-rule-service'
import { isRecordKeyShaped } from '@/domain/models/app/tables/record-id-service'
import { signedOutContext } from '@/domain/models/app/tables/row-level-evaluator-service'
import {
  rowReadClauseOf,
  type RowReadClause,
} from '@/domain/models/app/tables/row-level-rule-projection-service'
import {
  signedOutRowAdmission,
  type RowReadAdmission,
} from '@/domain/models/app/tables/row-read-admission-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { FetchSitemapRecords } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { RowLevelFilterNode } from '@/domain/models/app/tables/row-level-evaluator-service'

/**
 * A table's row-level read rule for a signed-out crawler, as the records API
 * asks it for a signed-out visitor: projected for the database
 * (`rowReadClauseOf`), so the sitemap reads the rows it lists and no other.
 */
const signedOutRowClause = (app: App, tableName: string): RowReadClause => {
  const table = findTableByName(app.tables, tableName)
  const rule = readerRowRule(table, undefined, app)
  if (rule.kind === 'none') return { kind: 'no-row' }
  if (rule.kind === 'all') return { kind: 'every-row' }
  const reader = buildSignedOutReader(app)
  const context = withHeldFields(signedOutContext(reader.session.userId, reader.role), table, app)
  return rowReadClauseOf(table?.rowLevelPermissions, context)
}

/** {@link signedOutRowClause} as a read's options: `undefined` when it admits no row. */
export const signedOutRowFilter = (
  app: App,
  tableName: string
): { readonly rowRule?: RowLevelFilterNode } | undefined => {
  const rule = signedOutRowClause(app, tableName)
  if (rule.kind === 'no-row') return undefined
  return rule.kind === 'clause' ? { rowRule: rule.node } : {}
}

/** The condition keeping the rows a grant admits, when only those are; none otherwise. */
export const grantedRowsFilter = (admission: RowReadAdmission): readonly DataFilter[] =>
  admission.kind === 'granted-rows'
    ? [{ field: 'id', operator: 'in' as const, value: [...admission.ids] }]
    : []

/** The reads a sitemap makes, and the app they are judged in. */
interface VisitorReads {
  readonly app: App
  readonly fetchRecords: FetchSitemapRecords
}

/** The ids among `ids` a visitor may read in `tableName`, or `undefined` when it hides none from her. */
const visitorsIdsAmong = async (
  { app, fetchRecords }: VisitorReads,
  tableName: string,
  ids: readonly string[]
): Promise<ReadonlySet<string> | undefined> => {
  const table = findTableByName(app.tables, tableName)
  const admission = signedOutRowAdmission(app, tableName)
  const ruled = signedOutRowFilter(app, tableName)
  if (table === undefined || admission.kind === 'no-row' || ruled === undefined) return new Set()
  if (admission.kind === 'every-row' && ruled.rowRule === undefined) return undefined
  const keys = ids.filter((id) => isRecordKeyShaped(id, table, app.auth?.scopeTables))
  if (keys.length === 0) return new Set()
  const wanted: Parameters<FetchSitemapRecords>[1] = {
    fields: ['id'],
    filter: [{ field: 'id', operator: 'in', value: keys }, ...grantedRowsFilter(admission)],
    sort: [{ field: 'id', direction: 'asc' }],
    pageSize: keys.length,
    page: 1,
    liveOnly: true,
    ...ruled,
  }
  const rows = await fetchRecords(tableName, wanted, app)
  return new Set(rows.map((row) => String(row['id'])))
}

/**
 * A collection's filter with each condition on many-to-many links comparing
 * only the linked records a visitor may read, as her records list compares
 * them: a link she may not read counts as none, in a condition asking whether
 * a record links any too.
 */
export const withVisitorsLinks = async (
  reads: VisitorReads,
  asked: readonly DataFilter[]
): Promise<readonly DataFilter[]> => {
  const { app } = reads
  const counted = uncountedTablesIn(asked).map(
    (name) =>
      [
        name,
        countedRowsOf(signedOutRowClause(app, name), signedOutRowAdmission(app, name)),
      ] as const
  )
  const filter = withCountedRows(asked, new Map(counted))
  const wanted = linkedIdsByRelatedTable(filter)
  if (wanted.size === 0) return filter
  // One table after another: a crawler's request holds one read at a time.
  const readable = await [...wanted].reduce<
    Promise<ReadonlyMap<string, ReadonlySet<string> | undefined>>
  >(async (before, [name, ids]) => {
    const known = await before
    return new Map([...known, [name, await visitorsIdsAmong(reads, name, ids)]])
  }, Promise.resolve(new Map()))
  return withReadableLinkedIds(filter, readable)
}
