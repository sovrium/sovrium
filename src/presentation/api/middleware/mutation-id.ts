/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  NO_WRITE_CONTEXT,
  WRITE_CONTEXT_VARIABLE,
} from '@/application/ports/services/write-context'
import { MUTATION_ID_HEADER, MUTATION_ID_PATTERN } from '@/domain/models/api/write-receipt'
import { logError } from '@/infrastructure/logging/logger'
import { answeredWatchOf } from '@/presentation/api/runtime/request-answered'
import {
  answerWriteReceipt,
  openRequestNotes,
  writeContractRouteOf,
} from '@/presentation/api/runtime/write-receipt-headers'
import { writeReceiptJudgesOf } from '@/presentation/api/tables/write-receipt-judges'
import { holdCallerFacts } from './stamped-session'
import type { App } from '@/domain/models/app'
import type { Context, Hono, Next } from 'hono'

/**
 * The write contract at the door of every write route a page calls.
 *
 * Mounted ahead of every other guard of those routes (the request guards, the
 * rate limits, the sign-in, the table and record checks, the body), it:
 *
 *  1. refuses a malformed `X-Sovrium-Mutation-Id` with `400`, before anything
 *     else is checked, the same way for every caller and every route, so the
 *     refusal says nothing about the table, the record or her rights; nothing
 *     is written and no run is recorded;
 *  2. installs the request's write context (`write-context.ts`): its programs,
 *     and any automation run it starts, carry the id into their change events
 *     (to the writer's session only) and note what they wrote and read; every
 *     other request under these paths gets one carrying only the request's
 *     answered signal, so a record write it reaches stops before its commit
 *     once a deadline answered in its place (`request-answered.ts`);
 *  3. once the route has answered, sets `X-Sovrium-Wrote` and, on an
 *     automation entry point, `X-Sovrium-Read-Set`, judged by what the caller
 *     reads (`runtime/write-receipt-headers.ts`).
 *
 * The id is never echoed, logged or stored with the activity log: it is a
 * correlation token, not a permission, and two writes sending it are two
 * writes. Reads ignore `X-Sovrium-Min-Generation` for now: with no server
 * cache every read is live, so a floor changes nothing.
 */

/** The paths the contract is mounted on; {@link writeContractRouteOf} decides which requests it serves. */
const WRITE_CONTRACT_PATHS = [
  '/api/tables/*',
  '/api/forms/*',
  '/api/automations/*',
  '/fn/*',
  // The engine's own write routes outside the tables.
  '/api/auth/*',
  '/api/account/*',
  '/api/admin/*',
  '/api/buckets/*',
  '/api/signatures/*',
]

/** The refusal of a malformed mutation id. */
const refuseMutationId = (c: Context): Response =>
  c.json(
    {
      success: false,
      code: 'BAD_REQUEST',
      message: "Invalid X-Sovrium-Mutation-Id: use 1 to 64 letters, digits, '-' or '_'.",
    },
    400
  )

/** The contract's middleware for `app`. */
const writeContract = (app: App) => {
  const judge = writeReceiptJudgesOf(app)
  const appTables = new Set((app.tables ?? []).map((table) => table.name))
  return async (c: Context, next: Next): Promise<Response | undefined> => {
    const route = writeContractRouteOf(c.req.method, c.req.path)
    if (route === undefined) {
      // No id and no receipt, but a record write it reaches (a booking's cancel, say) still
      // stops before its commit once a deadline answered the request in its place.
      c.set(WRITE_CONTEXT_VARIABLE, { ...NO_WRITE_CONTEXT, answered: answeredWatchOf(c) })
      await next()
      return undefined
    }
    // Sent twice, the header arrives as one value holding `, `: refused as malformed.
    const mutationId = c.req.header(MUTATION_ID_HEADER)
    if (mutationId !== undefined && !MUTATION_ID_PATTERN.test(mutationId)) {
      return refuseMutationId(c)
    }
    const notes = openRequestNotes(c, mutationId)
    c.set(WRITE_CONTEXT_VARIABLE, notes.context)
    // The receipt judges the caller after the session middleware has returned:
    // her memory stays open until it is built, so she is resolved once.
    await holdCallerFacts(c, async () => {
      await next()
      await answerWriteReceipt(c, {
        notes: notes.close(),
        appTables,
        entryPoint: route === 'entry-point',
        aboutPerson: route === 'directory',
        judge,
      }).catch((cause: unknown) => {
        // The write stands and its answer leaves: without a receipt, which the page
        // reads as "read everything again". Logged on the way past (E6).
        logError('[write-receipt] judging the receipt failed; answering without it', cause)
      })
    })
    return undefined
  }
}

/** Mount the write contract on the write routes of `app`, ahead of the guards that follow. */
export const applyWriteContract = <H extends Hono>(hono: H, app: App): H => {
  const middleware = writeContract(app)
  return WRITE_CONTRACT_PATHS.reduce((acc, path) => acc.use(path, middleware) as H, hono)
}
