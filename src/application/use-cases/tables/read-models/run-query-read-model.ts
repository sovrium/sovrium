/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One read of a declared read model (`GET /api/read-models/:name`), always as
 * its reader.
 *
 * The order of checks is the 404 ladder, and it runs BEFORE any param is
 * judged, so a param error never confirms that a read model exists:
 *
 *  1. an unknown name (or a kind this version does not run);
 *  2. a base table she may not read; for a visitor, any table she may not read;
 *  3. a grouping on a field she may not read, or a param bound to a condition
 *     on one;
 *
 * each the same `ReadModelNotFoundError`. Only then are the params, `limit`,
 * `offset` and `sort` judged (`ReadModelParamRefusedError`, naming the param),
 * and the read planned (`query-read-model-plan.ts`) and run in a constant
 * number of statements. A `query` read model writes no run.
 */

import { Effect } from 'effect'
import { ReadModelQueryRepository } from '@/application/ports/repositories/tables/read-model-query-repository'
import {
  groupColumnOf,
  paramNameOf,
  readModelLinkOf,
  tableOfApp,
} from '@/domain/models/app/app-read-model-service'
import {
  checkReadModelParams,
  isParamRefusal,
} from '@/domain/models/app/read-models/read-model-params-service'
import { labelTablesOf, planQueryReadModel, plannedColumns } from './query-read-model-plan'
import { readModelAccess, type TableAccess } from './read-model-access'
import {
  askedSort,
  notFoundAs,
  pageOf,
  paginationOf,
  readSetOf,
  refuse,
  SORT_REFUSAL,
  type ReadModelAnswer,
} from './read-model-answer'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'
import type { ReadModelQuery } from '@/domain/models/app/read-models'

/** The tables a read of `model` names: its base, then each include's. */
const tablesOf = (app: App, model: ReadModelQuery, base: Table): readonly Table[] => [
  base,
  ...(model.include ?? []).flatMap((include) => {
    const link = readModelLinkOf(app, base, include.field)
    return typeof link === 'string' || link.relatedTable.name === base.name
      ? []
      : [link.relatedTable]
  }),
]

/** Step 3 of the ladder: a grouping or a param-bound condition on a field she may not read. */
const steersOnUnreadable = (model: ReadModelQuery, access: TableAccess): boolean =>
  [
    ...(model.groupBy ?? []).map(groupColumnOf),
    ...(model.groupBy ? (model.fields ?? []) : []),
  ].some((field) => !access.readable(field)) ||
  (model.where ?? []).some(
    (condition) => paramNameOf(condition.value) !== undefined && !access.readable(condition.field)
  )

/** Steps 1 to 3 of the ladder: the read model and what its reader may read, or the one 404. */
const ladder = (app: App, name: string, session: Readonly<UserSession>) =>
  Effect.gen(function* () {
    const model = app.readModels?.find((candidate) => candidate.name === name)
    if (model?.kind !== 'query') return yield* notFoundAs(name)
    const base = tableOfApp(app, model.table)
    if (base === undefined) return yield* notFoundAs(name)
    const named = tablesOf(app, model, base)
    // A link's label is read when she may read its table, never required of her.
    const labelled = labelTablesOf(app, model, base).filter((table) => !named.includes(table))
    const { reader, access } = yield* readModelAccess(app, session, [...named, ...labelled])
    const baseAccess = access.get(base.name)
    if (baseAccess === undefined) return yield* notFoundAs(name)
    const visitorRefused =
      reader.signedOut && named.some((table) => access.get(table.name) === undefined)
    if (visitorRefused || steersOnUnreadable(model, baseAccess)) return yield* notFoundAs(name)
    return { model, base, reader, access, baseAccess }
  })

/** Step 4: the params, the page and the reader's order, each refused by name. */
const judgeQuery = (model: ReadModelQuery, query: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const checked = checkReadModelParams(model.params, query)
    if (isParamRefusal(checked)) return yield* refuse(checked.param, checked.error)
    const page = yield* pageOf(query)
    const asked = askedSort(query['sort'])
    if (asked === 'malformed') return yield* refuse('sort', SORT_REFUSAL)
    return { params: checked.values, page, asked }
  })

/** Answer one read of the read model `name` for the caller holding `session`. */
export const runQueryReadModel = (input: {
  readonly app: App
  readonly name: string
  readonly query: Readonly<Record<string, string>>
  readonly session: Readonly<UserSession>
}) =>
  Effect.gen(function* () {
    const { app } = input
    const read = yield* ladder(app, input.name, input.session)
    const { params, page, asked } = yield* judgeQuery(read.model, input.query)
    const unsorted = yield* planQueryReadModel({ ...read, app, params, page, sort: undefined })
    if (asked !== undefined && !plannedColumns(unsorted).has(asked.column)) {
      return yield* refuse('sort', SORT_REFUSAL)
    }
    const plan = asked === undefined ? unsorted : { ...unsorted, sort: [asked] }
    const answer = yield* (yield* ReadModelQueryRepository).run(plan)
    const tables = [
      plan.table,
      ...plan.includes.map((include) => include.table),
      ...(plan.labels ?? []).map((label) => label.table),
    ]
    const readSet = yield* readSetOf(app.name, [...new Set(tables)].toSorted())
    const cap = read.model.limit
    const limit = cap === undefined ? page.limit : Math.min(page.limit, cap)
    return {
      rows: answer.rows,
      pagination: paginationOf(answer.total, limit, page.offset),
      readSet,
    } satisfies ReadModelAnswer
  }).pipe(
    Effect.withSpan('tables.run-query-read-model', {
      attributes: { 'read-model.name': input.name },
    })
  )
