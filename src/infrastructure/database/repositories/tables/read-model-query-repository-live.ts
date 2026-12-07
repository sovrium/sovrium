/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Runs a planned `query` read model: its rows statement, then its total
 * statement (`read-model-query-sql.ts`), never more, and shapes the rows: an
 * include's json read back into a list or an object, its figures gathered
 * under its column, and every figure a driver hands back as text (a
 * PostgreSQL `bigint` or `numeric`) read as the number it is, so both engines
 * answer the same rows.
 */

import { Effect, Layer } from 'effect'
import {
  ReadModelQueryError,
  ReadModelQueryRepository,
  type ReadModelQueryPlan,
} from '@/application/ports/repositories/tables/read-model-query-repository'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap, passingFilterRefusal } from '@/infrastructure/database/sql/db-effect'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  includeFieldsColumn,
  includeMetricColumn,
  isAggregatePlan,
  labelColumn,
  readModelRowsStatement,
  readModelTotalStatement,
} from '@/infrastructure/database/table-queries/read-model-query-sql'

type Row = Readonly<Record<string, unknown>>

const wrap = makeDbWrap(passingFilterRefusal((cause) => new ReadModelQueryError({ cause })))

const NUMERIC_TEXT = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i

/** A figure as a number when the driver handed it back as numeric text. */
const asFigure = (value: unknown): unknown => {
  if (typeof value === 'bigint') return Number(value)
  return typeof value === 'string' && NUMERIC_TEXT.test(value) ? Number(value) : value
}

/** An include's json, whichever form the driver handed it back in. */
const asJson = (value: unknown): unknown => {
  return typeof value === 'string' ? parseJsonOr(value, null) : (value ?? null)
}

/** A record id as the records API spells it: its text, `null` kept. */
const asId = (value: unknown): unknown =>
  value === null || value === undefined ? null : String(asFigure(value))

/** The links' labels of one row, under `_display`, when it carries any. */
const labelsOf = (plan: ReadModelQueryPlan, raw: Row): Row => {
  const labels = (plan.labels ?? []).flatMap((label, index) => {
    const value = raw[labelColumn(index)]
    return value === null || value === undefined ? [] : [[label.column, String(value)] as const]
  })
  return labels.length === 0 ? {} : { _display: Object.fromEntries(labels) }
}

/** One cell of a row: an id or a link as text, a figure as a number, the rest as read. */
const cellOf = (
  ids: ReadonlySet<string>,
  figures: ReadonlySet<string>,
  key: string,
  value: unknown
): unknown => {
  if (ids.has(key)) return asId(value)
  return figures.has(key) ? asFigure(value) : value
}

/** One row as the answer carries it: includes gathered, ids spelled as text, figures as numbers. */
const shapeRow = (plan: ReadModelQueryPlan, raw: Row): Row => {
  const figures = new Set(plan.metrics.map((metric) => metric.name))
  const ids = new Set(['id', ...(plan.links ?? [])])
  const own = Object.fromEntries(
    Object.entries(raw)
      .filter(([key]) => !key.startsWith('__rm_'))
      .map(([key, value]) => [key, cellOf(ids, figures, key, value)])
  )
  const includes = plan.includes.map((include, index) => {
    if (include.fields !== undefined) {
      const json = asJson(raw[includeFieldsColumn(index)])
      return [include.column, json ?? (include.link.kind === 'to-one' ? null : [])] as const
    }
    const metrics = (include.metrics ?? []).map(
      (metric, position) =>
        [metric.name, asFigure(raw[includeMetricColumn(index, position)] ?? null)] as const
    )
    return [include.column, Object.fromEntries(metrics)] as const
  })
  return { ...own, ...labelsOf(plan, raw), ...Object.fromEntries(includes) }
}

/** The page of rows `plan` asks, never past its declared cap. */
const pageOf = (plan: ReadModelQueryPlan): { readonly count: number; readonly offset: number } => {
  const left = plan.cap === undefined ? plan.limit : Math.max(0, plan.cap - plan.offset)
  return { count: Math.min(plan.limit, left), offset: plan.offset }
}

export const ReadModelQueryRepositoryLive = Layer.effect(
  ReadModelQueryRepository,
  Effect.map(Database, ({ client: db, dialect }) =>
    ReadModelQueryRepository.of({
      run: (plan) =>
        wrap(async () => {
          const page = pageOf(plan)
          const rows =
            page.count === 0
              ? []
              : await executeRawTypedOn<Row>(
                  dialect.kind,
                  db,
                  readModelRowsStatement(dialect.kind, plan, page)
                )
          const totals = isAggregatePlan(plan) && plan.groups.length + plan.fields.length === 0
          const counted = totals
            ? 1
            : Number(
                (
                  await executeRawTypedOn<{ readonly total: unknown }>(
                    dialect.kind,
                    db,
                    readModelTotalStatement(dialect.kind, plan)
                  )
                )[0]?.total ?? 0
              )
          const total = plan.cap === undefined ? counted : Math.min(counted, plan.cap)
          return { rows: rows.map((row) => shapeRow(plan, row)), total }
        }).pipe(
          Effect.withSpan('tables.read-model-query', { attributes: { 'table.name': plan.table } })
        ),
    })
  )
)
