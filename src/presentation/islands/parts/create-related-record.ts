/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { writeThrough } from '../runtime/write-through'
import type { CreateRelatedOutcome } from './record-candidates'

interface CreatedRow {
  readonly id?: unknown
  readonly fields?: Readonly<Record<string, unknown>>
}

/** The canonical error envelope, as much of it as a refusal message needs. */
interface ErrorEnvelope {
  readonly message?: string
  readonly errors?: readonly { readonly message?: string }[]
}

/**
 * The most specific thing the server said about a refusal.
 *
 * The FIELD-LEVEL entry first: the envelope's summary says "Validation failed",
 * while `errors[0].message` names the column that blocked the create — the only
 * version a reader can act on.
 */
function refusalMessage(body: unknown): string {
  const envelope = body as ErrorEnvelope | undefined
  return envelope?.errors?.[0]?.message ?? envelope?.message ?? 'Could not create the record'
}

/** The id of a record the create endpoint just returned, at root or under `fields`. */
function createdId(body: unknown): string {
  const created = body as CreatedRow | undefined
  return String({ ...created, ...created?.fields }['id'] ?? '')
}

/**
 * Create a related record from the text the reader typed, and return its id.
 *
 * Posts `{ [displayField]: term }` to the EXISTING create endpoint, so the
 * related table's own required-column, format and permission rules judge the
 * write — no second validation is written here, the existing one is READ.
 */
export async function createRelatedRecord(
  args: {
    readonly relatedTable: string
    readonly displayField: string | undefined
    readonly term: string
  },
  write: typeof writeThrough
): Promise<CreateRelatedOutcome> {
  const { relatedTable, displayField, term } = args
  if (!displayField) {
    return { ok: false, message: 'This field declares no display column to create by' }
  }
  const values = { [displayField]: term }
  // The page's write: every list of the related table on the page shows the new record.
  const { ok, answer } = await write(
    { table: relatedTable, kind: 'create', values, quiet: true },
    (headers) =>
      fetch(`/api/tables/${encodeURIComponent(relatedTable)}/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        credentials: 'include',
        body: JSON.stringify({ fields: values }),
      })
  )
  return ok
    ? { ok: true, id: createdId(answer.body) }
    : { ok: false, message: refusalMessage(answer.body) }
}
