/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The grouped reads, as `SQL Read Shape` holds them (`check-sql-read-shape.ts`,
 * the seam its header names): the `GROUP BY` statements `computeGroupedAggregations`
 * runs (`src/infrastructure/database/table-queries/crud/crud-group.ts`), for every
 * table of the corpus with a field a grouping reads, on both dialects:
 *
 * - **one level**, bounded by value (`firstLevelLimit`, the first level of a
 *   grouped list): one statement, its groups ranked over the groups, never the rows;
 * - **two levels** in first-seen order (the depths of a grouped list): one
 *   statement per depth, each over the same filtered relation, its rows numbered
 *   in list order.
 *
 * Rules 1 to 4 hold each statement unchanged: no RELATED view read, each
 * relationship joined once, every relation placed, the same reads on both
 * dialects.
 *
 * **SC6.2 is not met here, and the census says so.** A grouping reads its table
 * through the table's OWN view (`maskedRelation` names the table, which is the
 * view when it has computed fields), so SQLite materialises every computed
 * column of every row, a rollup's whole related table included, to count groups
 * of a stored field. Each statement therefore declares its own view as
 * {@link CompiledRead.unmetOwnView}: allowed once, counted on the census line,
 * never silent. A change that groups on the stored rows (`windowRelationSql`,
 * as the list window does) deletes the declaration, and the census then fails a
 * view read.
 *
 * No database: the statements are recorded on the client of
 * `compileOnFakeClient`, which takes them however the engine sends them (a
 * transaction; a plain read for one level and one snapshot batch for several,
 * ADR-074 D6), so the census reads the same text from both shapes.
 *
 * Not covered: a grouping with a masked lookup (the mask is built from the
 * catalog at query time), bins, calendar intervals, percentiles and value
 * counts in the select list, and the bound values.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { shouldUseView } from '@/infrastructure/database/lookup/lookup-view-generators'
import { computeGroupedAggregations } from '@/infrastructure/database/table-queries/crud/crud-group'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { compileOnFakeClient } from './check-sql-read-shape-day-window'
import type { CompiledRead, CorpusApp, ReadSource } from './check-sql-read-shape'
import type { Table } from '@/domain/models/app/tables'
import type { GroupedAggregationConfig } from '@/infrastructure/database/table-queries/crud/crud-group'

type Dialect = 'sqlite' | 'postgres'

/** The stored field types a grouping reads in the corpus: one value per row, compared as is. */
const GROUPED_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-select',
  'status',
  'checkbox',
  'single-line-text',
])

/** The first two fields of `table` a grouping can read, outermost first. */
const groupFieldsOf = (table: Table): readonly string[] =>
  table.fields
    .filter((field) => GROUPED_FIELD_TYPES.has(field.type))
    .slice(0, 2)
    .map((field) => field.name)

/** The two groupings the census compiles for `table`: a bounded first level, then two depths. */
const groupingsOf = (
  table: Table
): readonly { readonly label: string; readonly config: GroupedAggregationConfig }[] => {
  const [outer, inner] = groupFieldsOf(table)
  if (outer === undefined) return []
  const base = { tableName: table.name, aggregate: { count: true } }
  return [
    {
      label: `group ${table.name} by ${outer}`,
      config: {
        ...base,
        levels: [{ field: outer }],
        order: { kind: 'by-value' },
        firstLevelLimit: 5,
      },
    },
    ...(inner === undefined
      ? []
      : [
          {
            label: `group ${table.name} by ${outer}, ${inner}`,
            config: {
              ...base,
              levels: [{ field: outer }, { field: inner }],
              order: { kind: 'first-seen' as const },
            },
          },
        ]),
  ]
}

/** Every grouped statement of `app` on `dialect`, one per depth, labelled. */
const compileApp = async (app: CorpusApp, dialect: Dialect): Promise<readonly CompiledRead[]> => {
  const reads: CompiledRead[] = []
  for (const table of app.tables) {
    const unmetOwnView = shouldUseView(table) ? sanitizeTableName(table.name) : undefined
    for (const { label, config } of groupingsOf(table)) {
      const statements = await compileOnFakeClient(
        table,
        dialect,
        { what: `the grouping of ${table.name}`, own: /^\s*SELECT\b/i },
        (db) => computeGroupedAggregations(db, beyondOrganizations(dialectOf(dialect)), config)
      )
      if (statements.length !== config.levels.length) {
        throw new Error(
          `SQL Read Shape: ${label} sent ${statements.length} statement(s), not ${config.levels.length}`
        )
      }
      statements.forEach((sql, index) =>
        reads.push({
          label: `${label} (depth ${index + 1})`,
          sql,
          fallbacks: [],
          ...(unmetOwnView === undefined ? {} : { unmetOwnView }),
        })
      )
    }
  }
  return reads
}

export const GROUPED_READS: ReadSource = { id: 'crud-group', compile: compileApp }
