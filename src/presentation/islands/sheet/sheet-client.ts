/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sheet island's two requests: a batch sent to the operations endpoint,
 * the one road a document is written by, as a write of the page, and the
 * record read that reloads the document after a conflict. Same origin, the
 * reader's own session.
 */

import { readAddress } from '../runtime/island-read'
import type {
  SheetCell,
  SheetDocument,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'
import type { SheetOperation } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-operations'

/** Which document: the table, the record and the sheet field. */
export interface SheetTarget {
  readonly table: string
  readonly recordId: string
  readonly field: string
}

/** What the endpoint answered a batch. */
export type BatchAnswer =
  | {
      readonly kind: 'stored'
      readonly version: number
      readonly rebased: boolean
      readonly cells: Readonly<Record<string, Readonly<Record<string, SheetCell | null>>>>
    }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'refused'; readonly code: string | undefined }
  | { readonly kind: 'failed' }

const recordPath = ({ table, recordId }: SheetTarget): string =>
  `/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}`

const operationsPath = (target: SheetTarget): string =>
  `${recordPath(target)}/sheets/${encodeURIComponent(target.field)}/operations`

/** The code of a refusal's first validation entry; never its sentence, which is the server's English. */
const refusalCode = (body: unknown): string | undefined => {
  const errors = (body as { readonly errors?: readonly { readonly code?: unknown }[] })?.errors
  const code = Array.isArray(errors) ? errors[0]?.code : undefined
  return typeof code === 'string' && code !== '' ? code : undefined
}

/** What a batch's answer means to the sheet, read from the write's answer. */
const batchAnswerOf = (status: number | undefined, body: unknown): BatchAnswer => {
  if (status === 409) return { kind: 'conflict' }
  if (status === 400) return { kind: 'refused', code: refusalCode(body) }
  const stored = body as { version?: unknown; rebased?: unknown; cells?: unknown } | undefined
  if (status !== 200 || typeof stored?.version !== 'number') return { kind: 'failed' }
  return {
    kind: 'stored',
    version: stored.version,
    rebased: stored.rebased === true,
    cells: (stored.cells ?? {}) as Extract<BatchAnswer, { kind: 'stored' }>['cells'],
  }
}

/**
 * Send one batch made on `version`, through the page's write
 * (`runtime/apply-write.ts`), loaded on the first batch: every other element
 * reading the record's table (a grid naming the plan's sheets, say) shows the
 * change from the write's own answer. The sheet says its own refusals and
 * conflicts. A network failure is answered `failed`, never thrown.
 */
export async function sendSheetBatch(
  target: SheetTarget,
  version: number,
  operations: readonly SheetOperation[]
): Promise<BatchAnswer> {
  try {
    const { beginWrite, answerOf } = await import('../runtime/apply-write')
    const write = beginWrite({
      table: target.table,
      kind: 'update',
      ids: [target.recordId],
      quiet: true,
    })
    const response = await fetch(operationsPath(target), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...write.headers },
      body: JSON.stringify({ version, operations }),
    }).catch(() => undefined)
    const answer = await answerOf(response)
    // The page refreshes from the answer while the sheet goes on: its next batch never waits for it.
    void write.settle(answer).catch(() => false)
    return batchAnswerOf(answer.status, answer.body)
  } catch {
    return { kind: 'failed' }
  }
}

/** The document as the records API serves it to this reader, or `undefined` when it cannot be read. */
export async function readSheetDocument(target: SheetTarget): Promise<SheetDocument | undefined> {
  try {
    // Read again inside the sheet's own exchange, which no reader leaves half way.
    const response = await readAddress(recordPath(target), { signal: undefined })
    if (response.status !== 200) return undefined
    const body = (await response.json()) as { readonly fields?: Readonly<Record<string, unknown>> }
    const document = body.fields?.[target.field] as SheetDocument | null | undefined
    return typeof document?.version === 'number' && Array.isArray(document.sheets)
      ? document
      : undefined
  } catch {
    return undefined
  }
}
