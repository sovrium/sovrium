/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { DuplicateStrategy, ImportRow } from './types'
import type {
  CheckImportResponse,
  ImportLinkSummary,
  ImportOutcomes,
} from '@/domain/models/api/tables/record-import'

/**
 * What the server says an import would do: its answer for each part of the
 * file it was asked about. The dialog shows it and sends what it lists; it
 * judges no row itself.
 */

/** The most rows one check takes; a longer file is asked about in several. */
export const CHECK_ROWS = 50_000

/** The most bytes of rows one check carries, under what a server holds a request to by default. */
export const CHECK_BYTES = 900_000

/** The most rows one import call carries. */
export const CALL_ROWS = 100

/** The rows are more than the server takes at once. */
export const TOO_LARGE = 413

/** The statuses that refuse rows, for what they hold or how much they weigh; any other says nothing about them. */
export const JUDGES_THE_ROWS: ReadonlySet<number> = new Set([400, 409, TOO_LARGE, 422])

/** One answer: what the import would do, why it was refused, or nothing when the server did not say. */
export type CheckAnswer = CheckImportResponse | { readonly refused: string } | undefined

export interface CheckRequest {
  readonly tableName: string
  readonly rows: readonly ImportRow[]
  readonly strategy: DuplicateStrategy
  /** The field the reader recognises a row by; the server proposes one without it. */
  readonly uniqueField: string | undefined
}

/** What a row weighs in the body of a request. */
const rowBytes = ({ record }: ImportRow): number => new Blob([JSON.stringify(record)]).size + 1

/** The rows of each check of a file: no more of them, and no heavier together, than one check takes. */
export const checkSlices = (
  rows: readonly ImportRow[],
  { most = CHECK_ROWS, bytes = CHECK_BYTES } = {}
): readonly (readonly ImportRow[])[] => {
  const weights = rows.map(rowBytes)
  const { starts } = weights.reduce(
    (cut, weighs, index) =>
      cut.starts.length === 0 ||
      index - (cut.starts.at(-1) ?? 0) === most ||
      cut.held + weighs > bytes
        ? { starts: [...cut.starts, index], held: weighs }
        : { starts: cut.starts, held: cut.held + weighs },
    { starts: [] as readonly number[], held: 0 }
  )
  return starts.map((start, slice) => rows.slice(start, starts[slice + 1]))
}

/** The strategy as the server names it. */
const sentAs = (strategy: DuplicateStrategy) => (strategy === 'skip' ? 'match' : strategy)

/** The calls of rows no check judged: each is sent, and the server judges it then. */
export const uncheckedCalls = ({
  rows,
  strategy,
  uniqueField,
}: Pick<CheckRequest, 'rows' | 'strategy' | 'uniqueField'>): CheckImportResponse => ({
  ...(uniqueField === undefined ? {} : { mergeOn: uniqueField }),
  ...{ links: [], notes: [] },
  parts: Array.from({ length: Math.ceil(rows.length / CALL_ROWS) }, (_, call) => ({
    strategy: sentAs(strategy),
    rows: rows
      .slice(call * CALL_ROWS, (call + 1) * CALL_ROWS)
      .map((_row, i) => call * CALL_ROWS + i),
  })),
})

/** Ask what importing `rows` would do. Writes nothing. */
export async function askCheck(
  { tableName, rows, strategy, uniqueField }: CheckRequest,
  signal?: AbortSignal
): Promise<CheckAnswer> {
  const response = await fetch(
    `/api/tables/${encodeURIComponent(tableName)}/records/import/check`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        records: rows.map(({ record }) => record),
        strategy: sentAs(strategy),
        ...(uniqueField === undefined || strategy === 'create' ? {} : { mergeOn: uniqueField }),
      }),
      ...(signal === undefined ? {} : { signal }),
    }
  ).catch(() => undefined)
  if (response === undefined) return undefined
  if (response.status === TOO_LARGE) return uncheckedCalls({ rows, strategy, uniqueField })
  const body = (await response.json().catch(() => undefined)) as
    (CheckImportResponse & { readonly message?: string }) | undefined
  if (response.ok) return body
  return JUDGES_THE_ROWS.has(response.status)
    ? { refused: body?.message ?? 'Bad Request' }
    : undefined
}

/** The checks of a whole file, one after the other; none is asked after one the server did not answer. */
export const askChecks = (
  request: CheckRequest,
  signal?: AbortSignal
): Promise<readonly CheckAnswer[]> =>
  checkSlices(request.rows).reduce<Promise<readonly CheckAnswer[]>>(async (before, rows) => {
    const answers = await before
    const last = answers.at(-1)
    if (answers.length > 0 && (last === undefined || 'refused' in last)) return answers
    return [...answers, await askCheck({ ...request, rows }, signal)]
  }, Promise.resolve([]))

const NO_OUTCOMES: ImportOutcomes = { added: 0, alreadyHere: 0, completed: 0, kept: 0, leftOut: 0 }

export const sumOutcomes = (all: readonly (ImportOutcomes | undefined)[]): ImportOutcomes =>
  all.reduce<ImportOutcomes>(
    (sum, one = NO_OUTCOMES) => ({
      added: sum.added + one.added,
      alreadyHere: sum.alreadyHere + one.alreadyHere,
      completed: sum.completed + one.completed,
      kept: sum.kept + one.kept,
      leftOut: sum.leftOut + one.leftOut,
    }),
    NO_OUTCOMES
  )

/** What each link's names became, over several answers: a name is added once. */
export const joinLinks = (all: readonly ImportLinkSummary[]): readonly ImportLinkSummary[] => {
  const joined = new Map<string, ImportLinkSummary>()
  for (const { field, tied, added } of all) {
    const before = joined.get(field)
    joined.set(field, {
      field,
      tied: tied + (before?.tied ?? 0),
      added: [...new Set([...(before?.added ?? []), ...added])],
    })
  }
  return [...joined.values()]
}
