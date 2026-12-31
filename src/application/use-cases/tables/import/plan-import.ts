/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an import would do with some rows, worked out as the person importing:
 * the names and the records are looked up here, the plan is the domain's
 * (`import-plan-service`). Reads only.
 */

import { Effect } from 'effect'
import { MAX_ROWS_PER_IMPORT_CALL } from '@/domain/models/api/tables/record-import'
import { comparableRow } from '@/domain/models/app/tables/import-cells-service'
import { importedLinksOf, nameIn } from '@/domain/models/app/tables/import-links-service'
import { importPartsOf } from '@/domain/models/app/tables/import-parts-service'
import {
  fillsOf,
  planImport,
  type ImportStrategy,
} from '@/domain/models/app/tables/import-plan-service'
import { NO_ROW_REFUSED, type RefusedRows } from '@/domain/models/app/tables/import-refusal-service'
import { matchKeyOf } from '@/domain/models/import/match-name-service'
import { findNames } from './import-names'
import { importLanguagesOf, type ImportContext } from './import-reach'
import { foreseeRefusals, refusedValues } from './import-refusals'
import { mayComplete } from './import-update-rights'
import { importRecogniser, judgeImport, type JudgedImport } from './import-verdicts'
import { readImportRows } from './read-import-rows'
import type { RowVerdict } from '@/domain/models/app/tables/import-verdict-service'

type Row = Readonly<Record<string, unknown>>

/** The rows to import, and how a row the table may already hold is treated. */
export interface ImportRequest {
  readonly rows: readonly Row[]
  readonly strategy: ImportStrategy
  /** The field the reader recognises a row by. */
  readonly mergeOn?: string | undefined
  /** False once the names to add were refused: each is left untied. */
  readonly addsNames?: boolean
  /** The rows as the file writes them, when `rows` were read otherwise. */
  readonly written?: readonly Row[] | undefined
  /** The rows that are not imported, and why. */
  readonly refused?: RefusedRows
  /** Whether the rows to add are judged as their import would judge them: a check. */
  readonly foresees?: boolean
}

/** Every row is written, whatever the table holds. */
const everyRow = (rows: readonly Row[], recogniser: string | undefined): JudgedImport => ({
  recogniser,
  verdicts: rows.map(() => ({ kind: 'added' })),
  stored: new Map(),
})

/** What becomes of each row, the refused ones compared with nothing. */
const judgedRows = (
  context: ImportContext,
  { strategy, mergeOn, refused = NO_ROW_REFUSED }: ImportRequest,
  compared: readonly Row[]
) =>
  Effect.gen(function* () {
    const open = compared.flatMap((row, index) => (refused.has(index) ? [] : [{ row, index }]))
    const rows = open.map(({ row }) => row)
    const judged =
      strategy === 'match' ? yield* judgeImport(context, rows, mergeOn) : everyRow(rows, mergeOn)
    const verdicts = new Map(open.map(({ index }, place) => [index, judged.verdicts[place]!]))
    return {
      ...judged,
      verdicts: compared.map(
        (_, index): RowVerdict =>
          verdicts.get(index) ?? { kind: 'refused', why: refused.get(index) ?? [] }
      ),
    }
  })

/** The rows completing a record the reader may not change. */
const refusedCompletions = (
  context: ImportContext,
  rows: readonly Row[],
  judged: JudgedImport,
  translatable: ReadonlySet<string>
) =>
  Effect.gen(function* () {
    const completing = judged.verdicts.flatMap((verdict, row) =>
      verdict.kind === 'completed'
        ? [
            {
              row,
              existing: judged.stored.get(verdict.id) ?? {},
              change: fillsOf(rows[row] ?? {}, verdict.fills, translatable),
            },
          ]
        : []
    )
    const allowed = yield* mayComplete(context, completing)
    return new Set(completing.flatMap(({ row }, index) => (allowed[index] === true ? [] : [row])))
  })

/** The plan of an import, and the field that recognised its rows. */
export const planImportOf = (context: ImportContext, request: ImportRequest) =>
  Effect.gen(function* () {
    const { app, tableName } = context
    const { rows, strategy, written, refused: notImported = NO_ROW_REFUSED } = request
    const named = rows.filter((_, index) => !notImported.has(index))
    const links = importedLinksOf(app, tableName)
    const looked = yield* Effect.forEach(links, (link) => {
      const cells = [...new Set(named.flatMap((row) => nameIn(row, link.field) ?? []))]
      return Effect.map(
        findNames(context, link, cells, request.addsNames !== false),
        (names) => [link.field, names] as const
      )
    })
    const found = new Map(looked)
    const compared = rows.map((row) => comparableRow(matchKeyOf, links, found, row))
    const judged = yield* judgedRows(context, request, compared)
    const { recogniser } = judged
    const verdicts =
      request.foresees === true
        ? yield* foreseeRefusals(context, compared, judged.verdicts)
        : judged.verdicts
    const translatable = new Set(Object.keys(importLanguagesOf(app, tableName)))
    const refused = yield* refusedCompletions(context, compared, judged, translatable)
    const plan = planImport({
      ...{ keyOf: matchKeyOf, tableName, links, found, rows, written, strategy },
      ...{ verdicts, recogniser, refused, translatable },
    })
    return { recogniser, plan }
  }).pipe(
    Effect.withSpan('tables.plan-import', {
      attributes: { 'table.name': context.tableName, rows: request.rows.length },
    })
  )

/**
 * What the import of a whole file would do, and the calls to make for it.
 * Writes nothing. A file that overwrites answers no outcome: which records it
 * changes is told by the write.
 */
export const checkImport = (context: ImportContext, request: ImportRequest) =>
  Effect.gen(function* () {
    const { strategy, mergeOn } = request
    const { rows, readings, unread } = yield* readImportRows(context, request.rows)
    const replacesBy =
      strategy === 'overwrite' ? yield* importRecogniser(context, rows, mergeOn) : undefined
    // Nothing to recognise a record by: every row is a new one.
    const sentAs = strategy === 'overwrite' && replacesBy === undefined ? 'create' : strategy
    const { recogniser, plan } = yield* planImportOf(context, {
      ...{ rows, strategy, mergeOn, written: request.rows },
      refused: yield* refusedValues(context, rows, unread),
      // Which rows an overwriting file adds is told by the write.
      foresees: sentAs !== 'overwrite',
    })
    const mergesOn = strategy === 'overwrite' ? replacesBy : recogniser
    return {
      ...(mergesOn === undefined ? {} : { mergeOn: mergesOn }),
      ...(sentAs === 'overwrite' ? {} : { outcomes: plan.outcomes }),
      links: plan.links,
      notes: plan.notes,
      ...(readings.length === 0 ? {} : { readings }),
      parts: importPartsOf(plan, sentAs, MAX_ROWS_PER_IMPORT_CALL),
    }
  }).pipe(
    Effect.withSpan('tables.check-import', {
      attributes: { 'table.name': context.tableName, rows: request.rows.length },
    })
  )
