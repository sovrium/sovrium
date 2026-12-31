/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cellWithout } from '@/domain/models/app/tables/import-several-names-service'
import { JUDGES_THE_ROWS, TOO_LARGE } from './import-check'
import { joinedReasons } from './import-notes'
import { UNTIED } from './import-untied'
import type { WriteAnswer } from '../../runtime/apply-write-words'
import type { SendAnswer } from './chunk-retry'
import type { ImportRow } from './types'
import type {
  CheckImportResponse,
  ImportRecordsResponse,
} from '@/domain/models/api/tables/record-import'

/** A row as one call sends it: its place in the part of the file that was checked with it. */
export interface SentRow extends ImportRow {
  readonly index: number
  readonly strategy: 'match' | 'create' | 'overwrite'
}

/**
 * The calls a check lists, with the rows they carry. A name the check tied to
 * nothing is left out of its cell: it was judged against the whole file, which
 * one call does not see.
 */
export const partsToSend = (
  rows: readonly ImportRow[],
  { parts, notes }: Pick<CheckImportResponse, 'parts' | 'notes'>
): readonly (readonly SentRow[])[] => {
  const untied = Map.groupBy(
    notes.filter(({ reason }) => UNTIED.has(reason)),
    ({ row, field }) => `${row} ${field}`
  )
  return parts.map(({ strategy, rows: indexes }) =>
    indexes.flatMap((index) => {
      const row = rows[index]
      if (row === undefined) return []
      const fields = Object.fromEntries(
        Object.entries(row.record.fields).flatMap(([field, cell]) => {
          const given =
            untied
              .get(`${index} ${field}`)
              ?.reduce((left, { value = cell }) => cellWithout(left, value), cell) ?? cell
          return given === cell || /[^\s,;"]/.test(given) ? [[field, given]] : []
        })
      )
      return [{ cells: row.cells, record: { fields }, index, strategy }]
    })
  )
}

/** The route's sentence for a taken unique value (`CONSTRAINT_MESSAGES.unique`, which the test holds it to). */
const TAKEN_VALUE = 'Resource already exists'

/** How a row refused alone is told, in the language of the page. */
export interface RefusalWords {
  /** A value its field refuses. */
  readonly invalid: (field: string, value: string) => string
  /** A value that must be unique, and that another record has. */
  readonly clash: string
  /** A row the server has no place for: it does not say why. */
  readonly unplaced: string
}

/** One thing the route refuses: its sentence, and the field and the app's own rule it names. */
interface Refusal {
  readonly message?: string
  readonly field?: string
  readonly rule?: string
}

/**
 * Why the route refused some rows. Its sentences are English and name a field
 * as the config does, so a value refused in a row sent alone is told in the
 * reader's words, and so is one another record already has. A rule the app
 * declares keeps the sentence its author wrote. So does the route for its other
 * conflicts (a linked record that is full, one awaiting approval): only their
 * sentence tells them from a taken value.
 */
export const refusalOf = (
  body: (Refusal & { readonly code?: string; readonly errors?: readonly Refusal[] }) | undefined,
  rows: readonly Pick<ImportRow, 'record'>[],
  words: RefusalWords
): string => {
  const { message = 'Bad Request', code, errors = [body ?? {}] } = body ?? {}
  if (rows.length !== 1) return message
  if (code === 'CONFLICT' && message === TAKEN_VALUE) return words.clash
  if (code !== 'VALIDATION_ERROR') return message
  const reasons = errors.map(({ field = '', rule, message: said = message }) => {
    const value = rows[0]?.record.fields[field]?.trim() ?? ''
    return rule !== undefined || value === '' ? said : words.invalid(field, value)
  })
  return joinedReasons(reasons)
}

/** The route has no place for these rows. */
const NO_PLACE = 404

/**
 * What the route's answer to the rows of one call means to the import. No
 * place for some rows is a refusal of them: the check, which is asked before
 * any row is refused for good, says whether the table takes the reader's rows
 * at all.
 */
export const sendAnswerOf = (
  { status = 0, body }: WriteAnswer,
  rows: readonly SentRow[],
  words: RefusalWords
): SendAnswer => {
  if (status >= 200 && status < 300) return body as ImportRecordsResponse
  if (status === NO_PLACE) return { refused: words.unplaced, unplaced: true }
  if (!JUDGES_THE_ROWS.has(status)) return undefined
  const told = body as Parameters<typeof refusalOf>[0]
  const refusal = status === TOO_LARGE ? { message: 'Too large', ...told } : told
  return { refused: refusalOf(refusal, rows, words) }
}
