/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `?envelope=lean` on a records list read (`GET /api/tables/:t/records` and a
 * view's records): each record of the answer carries its `id`, its `fields`
 * (already the ones `fields` names), and, of the envelope's other keys
 * (`createdAt`, `updatedAt`, `createdBy`, `updatedBy`), only those `fields`
 * names. Every other key the answer adds to a row (which write-only fields
 * hold a value, a control's verdict, what a rule locks, a list row's prepared
 * body) is kept as it is.
 *
 * It changes the shape of one answer, never what the reader may read: the
 * answer it trims is the one the route already judged for her, so it can only
 * leave keys out. `envelope=full`, the default, is the answer as it was. A
 * page's planned reads send it with the fields each element draws, and
 * `updatedAt` when the element can save the row (a save sends back the time it
 * started from).
 */

import { replaceResponse } from '@/presentation/api/runtime/replace-response'
import type { Context, Next } from 'hono'

type Row = Readonly<Record<string, unknown>>

/** The envelope keys a lean record keeps only when `fields` names them. */
const ENVELOPE_KEYS: ReadonlySet<string> = new Set([
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
])

/** The names a `fields` parameter lists. */
const namedIn = (fields: string | undefined): ReadonlySet<string> =>
  new Set(
    (fields ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '')
  )

/** `record` with the envelope keys `named` leaves out removed. */
export const leanRecord = (record: Row, named: ReadonlySet<string>): Row =>
  Object.fromEntries(
    Object.entries(record).filter(([key]) => !ENVELOPE_KEYS.has(key) || named.has(key))
  )

/** The records of an answer, each lean, or the answer as it was when it lists none. */
export const leanAnswer = (answer: Row, fields: string | undefined): Row => {
  const { records } = answer
  if (!Array.isArray(records)) return answer
  const named = namedIn(fields)
  return {
    ...answer,
    records: records.map((record: unknown) =>
      typeof record === 'object' && record !== null ? leanRecord(record as Row, named) : record
    ),
  }
}

/** Answers `envelope=lean` on a records list route, once the route has answered. */
const answerLeanEnvelope = async (c: Context, next: Next): Promise<void> => {
  await next()
  if (c.req.query('envelope') !== 'lean' || c.res.status !== 200) return
  const answer = (await c.res.clone().json()) as Row
  // The old answer's headers, less its length, which the new body changes.
  const headers = new Headers(c.res.headers)
  headers.delete('Content-Length')
  const { status } = c.res
  replaceResponse(
    c,
    new Response(JSON.stringify(leanAnswer(answer, c.req.query('fields'))), { status, headers })
  )
}

/** The middleware answering `envelope=lean` on a records list route. */
export const servesLeanEnvelope = () => answerLeanEnvelope
