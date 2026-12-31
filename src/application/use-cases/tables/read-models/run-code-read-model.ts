/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One read of a `code` read model (`GET /api/read-models/:name`), always as
 * its reader, on the read-only bridge (`read-only-bridge.ts`).
 *
 * The 404 ladder runs first, before any param is judged and before the code
 * runs: an unknown name, then a reader who may read none of its `reads` (a
 * visitor: any table of them she may not read). Only then are the params,
 * `limit`, `offset` and `sort` judged, each refused by name, and the code run
 * once, on a fresh worker, in one of the server's slots for code runs at once
 * (`code-read-model-admission.ts`). A failed run is kept in the run history under the
 * read model's name and answers a sanitised 500; a successful run is counted,
 * never kept. The answer names, in its read set, the tables the run actually
 * read and the reader may read.
 */

import { Data, Effect } from 'effect'
import { CodeReadModelAdmission } from '@/application/ports/services/code-read-model-admission'
import {
  runReadOnlyCode,
  type BridgeReader,
} from '@/application/use-cases/automations/action-handlers/read-only-bridge'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  checkReadModelParams,
  isParamRefusal,
} from '@/domain/models/app/read-models/read-model-params-service'
import { countReadModelRun, keepFailedReadModelRun } from './code-read-model-runs'
import { readModelAccess, readSetTablesFor } from './read-model-access'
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
import type { ReadModelCode } from '@/domain/models/app/read-models'
import type { CodeRunCaller } from '@/domain/models/app/read-models/code-run-admission-service'

/** A run of a read model's code failed: answered as a sanitised 500, its reason in the run history. */
export class ReadModelRunFailedError extends Data.TaggedError('ReadModelRunFailedError')<{
  readonly readModel: string
}> {}

type Row = Readonly<Record<string, unknown>>

/** Steps 1 and 2 of the ladder: the read model, and the tables of its `reads` she may read. */
const ladder = (app: App, name: string, session: Readonly<UserSession>) =>
  Effect.gen(function* () {
    const model = app.readModels?.find((candidate) => candidate.name === name)
    if (model?.kind !== 'code') return yield* notFoundAs(name)
    const tables = model.reads.flatMap((tableName): readonly Table[] => {
      const table = app.tables?.find((candidate) => candidate.name === tableName)
      return table === undefined ? [] : [table]
    })
    const { reader, access } = yield* readModelAccess(app, session, tables)
    const readable = tables.filter((table) => access.get(table.name) !== undefined)
    const visitorRefused = reader.signedOut && readable.length < tables.length
    if (readable.length === 0 || visitorRefused) return yield* notFoundAs(name)
    return { model, readable: new Set(readable.map((table) => table.name)) }
  })

/** Two cells compared: numbers as numbers, anything else as its text. */
const compareCells = (left: unknown, right: unknown): number => {
  if (typeof left === 'number' && typeof right === 'number') return left - right
  const [a, b] = [String(left), String(right)]
  return a < b ? -1 : a > b ? 1 : 0
}

const isEmpty = (value: unknown): boolean => value === null || value === undefined

/** The rows in the reader's order, an empty cell last, ties kept in the code's order. */
const sortedRows = (
  rows: readonly Row[],
  column: string,
  direction: 'asc' | 'desc'
): readonly Row[] => {
  return rows.toSorted((left, right) => {
    const [l, r] = [left[column], right[column]]
    if (isEmpty(l) || isEmpty(r)) return Number(isEmpty(l)) - Number(isEmpty(r))
    return direction === 'desc' ? compareCells(r, l) : compareCells(l, r)
  })
}

/** Step 3: the params, the page and the reader's order, each refused by name. */
const judgeQuery = (model: ReadModelCode, query: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const checked = checkReadModelParams(model.params, query)
    if (isParamRefusal(checked)) return yield* refuse(checked.param, checked.error)
    const page = yield* pageOf(query)
    const asked = askedSort(query['sort'])
    if (asked === 'malformed') return yield* refuse('sort', SORT_REFUSAL)
    return { params: Object.fromEntries(checked.values), page, asked }
  })

/** Who the bridge reads as: the signed-in reader, or a visitor. */
const bridgeReaderOf = (session: Readonly<UserSession>): BridgeReader =>
  isGuestSession(session.userId)
    ? { signedOut: true }
    : { signedOut: false, userId: session.userId }

/** Answer one read of the `code` read model `name` for the caller holding `session`. */
export const runCodeReadModel = (input: {
  readonly app: App
  readonly name: string
  readonly query: Readonly<Record<string, string>>
  readonly session: Readonly<UserSession>
  /** Who the run is counted against for the ceiling on runs at once: the read budget's caller. */
  readonly caller: CodeRunCaller
}) =>
  Effect.gen(function* () {
    const { app, name, session } = input
    const { model, readable } = yield* ladder(app, name, session)
    const { params, page, asked } = yield* judgeQuery(model, input.query)
    const reader = bridgeReaderOf(session)
    // A slot is taken only past the 404 ladder and the params: a refusal never says a read model exists.
    const admission = yield* CodeReadModelAdmission
    const run = yield* admission
      .withSlot(
        input.caller,
        runReadOnlyCode({ app, name, code: model.code, reads: model.reads, params, reader })
      )
      .pipe(
        // A refused run never ran: nothing is kept, it is only counted.
        Effect.tapError(() => countReadModelRun({ name, durationMs: 0, refused: true }))
      )
    if (!run.ok) {
      const readerId = reader.signedOut ? undefined : reader.userId
      yield* keepFailedReadModelRun({
        name,
        error: run.error,
        kind: run.kind,
        durationMs: run.durationMs,
        readerId,
      })
      return yield* new ReadModelRunFailedError({ readModel: name })
    }
    yield* countReadModelRun({ name, durationMs: run.durationMs })
    if (asked !== undefined && !run.rows.some((row) => Object.hasOwn(row, asked.column))) {
      return yield* refuse('sort', SORT_REFUSAL)
    }
    const ordered =
      asked === undefined ? run.rows : sortedRows(run.rows, asked.column, asked.direction)
    // The tables the code named, and those their lookups, rollups and labels read for her.
    const named = run.readTables.filter((table) => readable.has(table))
    const readSet = yield* readSetOf(app.name, yield* readSetTablesFor(app, session, named))
    return {
      rows: ordered.slice(page.offset, page.offset + page.limit),
      pagination: paginationOf(ordered.length, page.limit, page.offset),
      readSet,
    } satisfies ReadModelAnswer
  }).pipe(
    Effect.withSpan('tables.run-code-read-model', { attributes: { 'read-model.name': input.name } })
  )
