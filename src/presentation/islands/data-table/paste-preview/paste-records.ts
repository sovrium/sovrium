/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { matchHeaderToField } from '@/domain/kernel/matching/shared-words'
import {
  coerceFieldValue,
  type CoercedFieldValue,
  type CoercionWords,
} from '../../runtime/field-value-coercion'
import { newRecordValues } from '../new-record-values'
import { SKIP_VALUE } from './skip-value'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ParsedTsv } from './parse-tsv'

/** Auto-resolve each pasted header to a field (or {@link SKIP_VALUE}). */
export function buildInitialMappings(
  headers: readonly string[],
  tableFields: readonly string[]
): readonly string[] {
  return headers.map((header) => matchHeaderToField(header, tableFields) ?? SKIP_VALUE)
}

/**
 * Build the batch-create payload from the parsed clipboard data and the
 * per-column mappings.
 *
 * Columns mapped to {@link SKIP_VALUE} are excluded entirely. Cells whose
 * value the shared coercion rule refuses (flagged in the preview) are dropped
 * from that row's payload so the valid columns still import — the row lands
 * with the type-incompatible field left blank rather than failing the whole
 * batch. Accepted values are sent TYPED — a numeric column receives a number,
 * never the digits as a string — which is the same rule the fill handle and
 * the create flow write through. A record takes what the grid's filter says of
 * it (`newRecordValues`) where nothing usable is pasted for the field. `words` word the rule's refusals in the page
 * language.
 */
export function buildRecords(
  parsed: ParsedTsv,
  mappings: readonly string[],
  fieldMeta?: FieldMetaMap,
  words?: CoercionWords
): readonly { fields: Record<string, CoercedFieldValue> }[] {
  const placed = newRecordValues(fieldMeta)
  return parsed.rows.map((row) => {
    const fields = mappings.reduce<Record<string, CoercedFieldValue>>(
      (acc, target, columnIndex) => {
        if (target === SKIP_VALUE) return acc
        const value = row[columnIndex] ?? ''
        const coerced = coerceFieldValue(value, fieldMeta?.[target]?.type, target, words)
        if (!coerced.ok) return acc
        // A blank pasted into a typed column is left off the row rather than
        // written as NULL: paste creates records, and an absent field takes the
        // column's own default.
        if (coerced.value === null) return value === '' ? acc : { ...acc, [target]: value }
        return { ...acc, [target]: coerced.value }
      },
      placed
    )
    return { fields }
  })
}

/** Outcome of a paste batch-create: how many rows landed + their record ids. */
export interface PasteCreateResult {
  /** Number of records the server reported as created. */
  readonly created: number
  /** Ids of the created records, used to power the post-paste Undo action. */
  readonly recordIds: readonly string[]
}

/** The ids of the records a batch create's answer lists. */
const createdIdsOf = (body: unknown): readonly string[] =>
  (
    (body as { readonly records?: readonly { readonly id?: string | number }[] } | undefined)
      ?.records ?? []
  )
    .map((r) => (r.id === undefined ? '' : String(r.id)))
    .filter((id) => id.length > 0)

/**
 * Batch-create the given records against the table records API, as ONE write
 * of the page (`runtime/apply-write.ts`, loaded on the first paste): every
 * element reading the table, the grid pasted into included, shows the new
 * records from the write's own answer, and a refusal is said in an alert.
 *
 * Requests `returnRecords` so the created ids can power an Undo action.
 */
export async function batchCreatePastedRecords(
  tableName: string,
  records: readonly { fields: Record<string, CoercedFieldValue> }[]
): Promise<PasteCreateResult> {
  if (records.length === 0) return { created: 0, recordIds: [] }
  const { beginWrite, answerOf } = await import('../../runtime/apply-write')
  const write = beginWrite({ table: tableName, kind: 'create' })
  const response = await fetch(`/api/tables/${encodeURIComponent(tableName)}/records/batch`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...write.headers },
    body: JSON.stringify({ records, returnRecords: true }),
  }).catch(() => undefined)
  const answer = await answerOf(response)
  if (!(await write.settle(answer))) return { created: 0, recordIds: [] }
  const created = (answer.body as { readonly created?: number } | undefined)?.created
  return { created: created ?? records.length, recordIds: createdIdsOf(answer.body) }
}

/** Max ids accepted per batch-delete request (server-enforced). */
const DELETE_CHUNK_SIZE = 100

/**
 * Hard-delete the given records, the Undo action for a completed paste, as ONE
 * write of the page: the records leave every element at once, and come back
 * if the server refuses. The ids are sent in chunks of the server's
 * per-request batch-delete cap, so an undo of a large paste (100+ rows) still
 * succeeds; every chunk carries the write's id.
 */
export async function undoPastedRecords(
  tableName: string,
  recordIds: readonly string[]
): Promise<void> {
  if (recordIds.length === 0) return
  const { beginWrite, combinedAnswer, sendPart } = await import('../../runtime/apply-write')
  // An undo is not announced, and offers no undo of its own.
  const write = beginWrite({ table: tableName, kind: 'delete', ids: recordIds, announce: false })
  const chunkCount = Math.ceil(recordIds.length / DELETE_CHUNK_SIZE)
  const chunks = Array.from({ length: chunkCount }, (_, i) =>
    recordIds.slice(i * DELETE_CHUNK_SIZE, (i + 1) * DELETE_CHUNK_SIZE)
  )
  const address = `/api/tables/${encodeURIComponent(tableName)}/records/batch/delete`
  const answers = await Promise.all(chunks.map((ids) => sendPart(address, { ids }, write)))
  // One chunk refused: every record comes back, the refusal is said once, and the
  // table is read again, so the records the other chunks did delete leave.
  await write.settle(combinedAnswer(answers, 'refused'))
}
