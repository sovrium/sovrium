/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  buildSignedOutReader,
  buildSyntheticSession,
} from '@/application/use-cases/automations/build-guest-session'
import {
  buildDetailPathMap,
  resolveDetailPath,
} from '@/application/use-cases/search/command-search'
import {
  tableScanFor,
  type RecordSearchScope,
} from '@/application/use-cases/search/record-search-scope'
import { listRecordsAsCaller } from '@/application/use-cases/tables/list-records-as-caller'
import { RECORD_SEARCH_GROUP_WINDOW } from '@/domain/models/api/search/record-search'
import {
  exactSearchCondition,
  readableSearchColumns,
  typoSearchCondition,
  type SearchConditionNode,
} from '@/domain/models/app/tables/record-search-filter-service'
import { recordTitleOf } from '@/domain/models/app/tables/record-title-service'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { typoBudgetsFor } from '@/domain/models/app/tables/typo-search-service'
import { SHARED_POOL_FANOUT_CONCURRENCY } from '@/infrastructure/database/sql/db-effect'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/table-repository'
import type {
  RecordSearchGroup,
  RecordSearchHit,
  RecordSearchResponse,
} from '@/domain/models/api/search/record-search'
import type { App, Table } from '@/domain/models/app'

/**
 * The grouped records search (`GET /api/search/records`): one query asked of
 * several tables, answered one group per table.
 *
 * Each group is what that table's records search (`?q=` on the records
 * endpoint) answers this reader, read through the records list program AS
 * her: the table read gate, her row-level rule and the rows granted to her
 * (`tableScanFor`), her field read grants and masks (the list program), the
 * deleted records left out, the window of {@link RECORD_SEARCH_GROUP_WINDOW}
 * and the true total. The exact search runs first; when it finds nothing the
 * second try tolerates one typo per word, as the records endpoint's does.
 *
 * A table she may not read, a table the app does not declare, a table held
 * in an outside database and a table where nothing she may read matches all
 * answer alike: no group. The tables are read in parallel, at most
 * `SHARED_POOL_FANOUT_CONCURRENCY` at a time (the shared pool's fan-out), each
 * read bounded by the database statement timeout like every list read.
 */

/** Who reads: her record scope, and the role, groups and session the list program reads as. */
interface GroupReader {
  readonly scope: RecordSearchScope
  readonly role: string
  readonly groups: readonly string[]
  readonly session: UserSession
}

/** The reader the records list reads as, for `scope`. */
const readerOf = (app: App, scope: RecordSearchScope): GroupReader => {
  if (scope.kind === 'scoped') {
    const { reader } = scope
    return {
      scope,
      role: reader.role,
      groups: reader.groups,
      session: buildSyntheticSession(reader.userId),
    }
  }
  // The signed-out reader the records endpoint answers a visitor as.
  return { scope, ...buildSignedOutReader(app) }
}

/** One window of `table`'s records under `condition`, as the reader lists them. */
const windowOf = (
  app: App,
  table: Table,
  input: {
    readonly reader: GroupReader
    readonly rowFilter: QueryFilterNode | undefined
    readonly condition: SearchConditionNode
  }
) =>
  listRecordsAsCaller({
    app,
    tableName: table.name,
    session: input.reader.session,
    role: input.reader.role,
    groups: input.reader.groups,
    rowFilter: input.rowFilter === undefined ? undefined : { and: [input.rowFilter] },
    clauses: [input.condition as QueryFilterNode],
    limit: RECORD_SEARCH_GROUP_WINDOW,
  })

/** `table`'s group for `query`, or `undefined` when it holds none she may read. */
const groupOf = (
  app: App,
  table: Table,
  input: {
    readonly query: string
    readonly reader: GroupReader
    readonly detailPaths: ReadonlyMap<string, string>
    /** The neighbour lookups this table's second try may spend (`typoBudgetsFor`). */
    readonly budget: number
  }
) =>
  Effect.gen(function* () {
    const { query, reader, detailPaths, budget } = input
    const scan = yield* tableScanFor(app, table, reader.scope)
    if (scan === undefined) return undefined
    const caller = { role: reader.role, groups: reader.groups }
    const search = {
      app,
      table,
      term: query,
      visible: (columns: readonly string[]) =>
        readableSearchColumns(app, table.name, caller, columns),
    }
    const read = { reader, rowFilter: scan.rowFilter }
    const exact = yield* windowOf(app, table, { ...read, condition: exactSearchCondition(search) })
    const typo =
      (exact.pagination?.total ?? 0) === 0 ? typoSearchCondition(search, budget) : undefined
    const page =
      typo === undefined ? exact : yield* windowOf(app, table, { ...read, condition: typo })
    const total = page.pagination?.total ?? 0
    if (total === 0) return undefined
    const records = page.records.map((record): RecordSearchHit => {
      const id = String(record.id)
      const href = resolveDetailPath(detailPaths, table.name, id)
      const fields = (record.fields ?? {}) as Readonly<Record<string, unknown>>
      return {
        id,
        title: recordTitleOf(table.fields, { ...fields, id: record.id }),
        ...(href === undefined ? {} : { href }),
      }
    })
    const group: RecordSearchGroup = { table: table.name, total, records }
    return group
  }).pipe(
    Effect.withSpan('search.record-search-group', { attributes: { 'table.name': table.name } })
  )

/**
 * The grouped answer for `query` over `tableNames`, in the order asked, for
 * the reader `scope` names. `query` is trimmed and at least two characters,
 * and `tableNames` already bounded, by the route.
 */
export const searchRecordGroups = Effect.fn('search.search-record-groups')(function* (
  app: App,
  query: string,
  tableNames: readonly string[],
  scope: RecordSearchScope
) {
  const reader = readerOf(app, scope)
  const detailPaths = buildDetailPathMap(app)
  const tables = [...new Set(tableNames)].flatMap((name) => {
    const table = app.tables?.find((candidate) => candidate.name === name)
    return table === undefined || isOutsideTable(table) ? [] : [table]
  })
  // One budget of neighbour lookups for the request, shared in the tables' order:
  // decided by the query alone, as if every table tried again.
  const budgets = typoBudgetsFor(query, tables.length)
  const groups = yield* Effect.forEach(
    tables,
    (table, index) =>
      groupOf(app, table, { query, reader, detailPaths, budget: budgets[index] ?? 0 }),
    { concurrency: SHARED_POOL_FANOUT_CONCURRENCY }
  )
  return {
    query,
    groups: groups.flatMap((group) => (group === undefined ? [] : [group])),
  } satisfies RecordSearchResponse
})
