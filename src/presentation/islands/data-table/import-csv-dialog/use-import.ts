/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { settleChunks, type Settled } from './chunk-retry'
import { partsToSend, sendAnswerOf, type RefusalWords, type SentRow } from './import-calls'
import {
  askCheck,
  CALL_ROWS,
  checkSlices,
  joinLinks,
  sumOutcomes,
  uncheckedCalls,
  type CheckAnswer,
} from './import-check'
import { joinedReasons, refusedRowsOf, refusesRow } from './import-notes'
import { untiedNamesOf } from './import-untied'
import { reportUrl } from './read-import-rows'
import type { WriteAnswer } from '../../runtime/apply-write-words'
import type { CsvPreview, DuplicateStrategy, ImportResult, ImportRow, ReportedRow } from './types'
import type {
  CheckImportResponse,
  ImportNote,
  ImportRecordsResponse,
} from '@/domain/models/api/tables/record-import'

/** What importing one checked part of the file did. */
interface PartDone extends Omit<ImportResult, 'failed' | 'reasons' | 'untied' | 'errorReportUrl'> {
  readonly failed: readonly { readonly row: ImportRow; readonly reason?: string }[]
  /** What was not done as the file says, by row. */
  readonly notes: readonly { readonly row: ImportRow; readonly note: ImportNote }[]
  readonly stopped: boolean
}

/** Send the rows of one call, with what the check of the whole file settled. */
type Send = (
  rows: readonly SentRow[],
  check: Pick<CheckImportResponse, 'mergeOn' | 'readings'>
) => Promise<WriteAnswer>

/** How a call is sent, and how what it refuses is told. */
interface Road {
  readonly send: Send
  readonly refusalWords: RefusalWords
  /** The words of one thing the server says of a row. */
  readonly noteWords: (note: ImportNote) => string
  /** Told of the rows done with, each once, as the answers come. */
  readonly onDone: (rows: number) => void
}

/** The counts of the rows a check does not send: the ones the app keeps as they are. */
const unsentOutcomes = ({ outcomes }: CheckImportResponse) =>
  outcomes && { ...outcomes, added: 0, completed: 0 }

/** One call the server answered: the rows it carried, and what it says it did with them. */
interface AnsweredCall {
  readonly sent: readonly SentRow[]
  readonly body: ImportRecordsResponse
}

/** What came of the calls of one check, and the answers of the ones the server took. */
interface CallsDone {
  readonly settled: Settled<SentRow>
  readonly answers: readonly AnsweredCall[]
}

/** Count what the calls of one check did, with what the check left as it was. */
const tally = (
  rows: readonly ImportRow[],
  check: CheckImportResponse,
  { settled, answers }: CallsDone,
  noteWords: Road['noteWords']
): PartDone => {
  const matched = answers.flatMap(({ body }) => body.outcomes ?? [])
  const { completed } = sumOutcomes(matched)
  const outcomes = sumOutcomes([
    unsentOutcomes(check),
    ...matched,
    { ...sumOutcomes([]), added: settled.created - sumOutcomes(matched).added },
  ])
  const checkedNotes = check.notes.flatMap((note) => {
    const row = rows[note.row]
    return row === undefined || refusesRow(note) ? [] : [{ row, note }]
  })
  const foreseen = refusedRowsOf(check.notes, noteWords).flatMap(({ row: index, reason }) => {
    const row = rows[index]
    return row === undefined ? [] : [{ row, reason }]
  })
  const writtenNotes = answers.flatMap(({ sent, body }) =>
    (body.notes ?? []).flatMap((note) => {
      const row = rows[sent[note.row]?.index ?? -1]
      return row === undefined ? [] : [{ row, note }]
    })
  )
  return {
    created: settled.created,
    updated: settled.updated - completed,
    outcomes,
    links: joinLinks(answers.flatMap(({ body }) => body.links ?? [])),
    failed: [
      ...foreseen,
      ...settled.failed.map(({ row, ...reason }) => ({ row: rows[row.index] ?? row, ...reason })),
    ],
    notes: [...checkedNotes, ...writtenNotes],
    stopped: settled.stopped,
  }
}

/** Send the calls of one check. */
async function importChecked(
  rows: readonly ImportRow[],
  check: CheckImportResponse,
  { send, refusalWords, noteWords, onDone }: Road
): Promise<PartDone> {
  let answers: readonly AnsweredCall[] = []
  const calls = partsToSend(rows, check)
  // The rows the check sends nowhere are done with: here already, or refused.
  onDone(rows.length - calls.flat().length)
  const settled = await settleChunks(
    calls,
    async (sent) => {
      const answer = sendAnswerOf(await send(sent, check), sent, refusalWords)
      if (answer !== undefined && !('refused' in answer)) {
        answers = [...answers, { sent, body: answer }]
      }
      return answer
    },
    onDone
  )
  return tally(rows, check, { settled, answers }, noteWords)
}

/**
 * Import a file that fits in one call without checking it first: the call
 * judges the whole file by itself. Nothing when the server refused it, or had
 * no place for it, a row of it being wrong: the file is then checked, and sent
 * as the check says.
 */
async function importInOneCall(
  { rows, strategy, uniqueField, checks }: RunImportParams,
  road: Road
): Promise<PartDone | undefined> {
  const { send, refusalWords, noteWords } = road
  if (checks !== undefined || strategy === 'overwrite') return undefined
  if (rows.length === 0 || rows.length > CALL_ROWS) return undefined
  const whole = uncheckedCalls({ rows, strategy, uniqueField })
  const [sent = []] = partsToSend(rows, whole)
  const answer = sendAnswerOf(await send(sent, whole), sent, refusalWords)
  if (answer === undefined) return importPart(rows, undefined, road)
  if ('refused' in answer) return undefined
  const settled = { ...answer, failed: [], stopped: false }
  return tally(rows, whole, { settled, answers: [{ sent, body: answer }] }, noteWords)
}

const NOTHING_DONE: Omit<PartDone, 'failed' | 'stopped'> = {
  created: 0,
  updated: 0,
  outcomes: sumOutcomes([]),
  links: [],
  notes: [],
}

/** One line per row of the file, its reasons joined. */
export const reportedRows = (
  failed: readonly { readonly row: ImportRow; readonly reason: string }[]
): readonly ReportedRow[] =>
  [...Map.groupBy(failed, ({ row }) => row)].map(([row, same]) => ({
    cells: row.cells,
    reason: joinedReasons(same.map(({ reason }) => reason)),
  }))

interface RunImportParams {
  readonly tableName: string
  readonly rows: readonly ImportRow[]
  readonly errorRows: readonly ReportedRow[]
  readonly strategy: DuplicateStrategy
  readonly uniqueField: string | undefined
  /** What the check step was told, or is waiting for; absent when the reader skipped it. */
  readonly checks: Promise<readonly CheckAnswer[]> | undefined
  /** The reason a row the import never sent is reported with. */
  readonly busyReason: string
  /** The words of one thing the import did not do as the file says. */
  readonly noteWords: (note: ImportNote) => string
  readonly refusalWords: RefusalWords
  /** The file as the reader gave it, which the report is written like. */
  readonly file: Pick<CsvPreview, 'headers' | 'separator'>
  /** The heading of the report's reasons. */
  readonly reviewColumn: string
  /** Told of the rows done with, each once, as the server answers. */
  readonly onDone: (rows: number) => void
}

/** The import's one write of the page, begun by its first call. */
const pageWrite = async (tableName: string) => {
  const { beginWrite, combinedAnswer, sendPart } = await import('../../runtime/apply-write')
  const address = `/api/tables/${encodeURIComponent(tableName)}/records/import`
  let write: ReturnType<typeof beginWrite> | undefined
  let answers: readonly WriteAnswer[] = []
  const send: Send = async (sent, { mergeOn, readings }) => {
    write ??= beginWrite({ table: tableName, kind: 'create', quiet: true })
    const strategy = sent[0]?.strategy ?? 'create'
    const records = sent.map(({ record }) => record)
    const merge = strategy === 'create' || mergeOn === undefined ? {} : { mergeOn }
    const read = readings === undefined ? {} : { readings }
    const answer = await sendPart(address, { records, strategy, ...merge, ...read }, write)
    answers = [...answers, answer]
    return answer
  }
  // A file the app already holds whole sent nothing, and is no write.
  return { send, settle: async () => write?.settle(combinedAnswer(answers)) }
}

/** Import one checked part of the file, or say why none of it was. */
const importPart = (
  rows: readonly ImportRow[],
  check: CheckAnswer,
  road: Road
): Promise<PartDone> | PartDone => {
  if (check === undefined) {
    return { ...NOTHING_DONE, failed: rows.map((row) => ({ row })), stopped: true }
  }
  if ('refused' in check) {
    const failed = rows.map((row) => ({ row, reason: check.refused }))
    road.onDone(rows.length)
    return { ...NOTHING_DONE, failed, stopped: false }
  }
  return importChecked(rows, check, road)
}

/** Import the file as its checks say, one checked part after the other. */
const importByChecks = async (
  { tableName, rows: all, strategy, uniqueField, checks }: RunImportParams,
  road: Road
): Promise<readonly PartDone[]> => {
  const asked = await checks
  return checkSlices(all).reduce<Promise<readonly PartDone[]>>(async (before, rows, index) => {
    const parts = await before
    if (parts.at(-1)?.stopped === true) return [...parts, await importPart(rows, undefined, road)]
    // The rows of a longer file are checked again once the ones before them are written.
    const check =
      index === 0 && asked !== undefined
        ? asked[0]
        : await askCheck({ tableName, rows, strategy, uniqueField })
    return [...parts, await importPart(rows, check, road)]
  }, Promise.resolve([]))
}

/** The rows of the file that failed, or were not written as they read, with why. */
const reportOf = (
  done: readonly PartDone[],
  { busyReason, noteWords }: Pick<RunImportParams, 'busyReason' | 'noteWords'>
) =>
  reportedRows(
    done.flatMap(({ failed, notes }) => [
      ...failed.map(({ row, reason }) => ({ row, reason: reason ?? busyReason })),
      ...notes.map(({ row, note }) => ({ row, reason: noteWords(note) })),
    ])
  )

/**
 * Import the rows through the table's import route — the one road an operator
 * can make silent (`import: { fireEvents: false }`) — in the calls the check
 * lists, or in one when the whole file fits and no check was shown, one after the other, and return the combined `ImportResult`. A call
 * the route refuses is split until each row it accepts is written; a row it
 * refuses, or one never sent because the import stopped, is failed and listed
 * in the report, beside what the server did not do as a row says. The import
 * is one write of the page (`runtime/apply-write.ts`): every call carries its
 * id, and its answers together refresh every element reading the table, once;
 * the dialog says its own refusals. What becomes of each row is the server's
 * to say: this only carries its answer out.
 */
export async function runImport(params: RunImportParams): Promise<ImportResult> {
  const { tableName, errorRows, refusalWords, noteWords, onDone, file, reviewColumn } = params
  const { send, settle } = await pageWrite(tableName)
  const road = { send, refusalWords, noteWords, onDone }
  // The rows a required value is missing from are refused before any call.
  onDone(errorRows.length)
  const whole = await importInOneCall(params, road)
  const done = whole === undefined ? await importByChecks(params, road) : [whole]
  await settle()
  const count = (of: (part: PartDone) => number) => done.reduce((sum, part) => sum + of(part), 0)
  return {
    created: count((part) => part.created),
    updated: count((part) => part.updated),
    failed: errorRows.length + count((part) => part.failed.length),
    reasons: [
      ...new Set([
        ...errorRows.map(({ reason }) => reason),
        ...done.flatMap(({ failed }) => failed.map(({ reason }) => reason ?? params.busyReason)),
      ]),
    ],
    untied: untiedNamesOf(done.flatMap(({ notes }) => notes.map(({ note }) => note))),
    outcomes: sumOutcomes(done.map((part) => part.outcomes)),
    links: joinLinks(done.flatMap((part) => part.links)),
    errorReportUrl: reportUrl([...errorRows, ...reportOf(done, params)], file, reviewColumn),
  }
}
