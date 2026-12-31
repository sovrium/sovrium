/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { READ_SET_HEADER, WRITE_RECEIPT_HEADER } from '@/domain/models/api/write-receipt'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { isImportCheck } from '@/domain/models/app/tables/import-check-service'
import {
  readSetOf,
  writeReceiptOf,
  type ReadSetTable,
  type ReceiptRow,
  type TableReadJudges,
} from '@/domain/models/app/tables/write-receipt-service'
import { getSessionContext } from './context-helpers'
import { layerResponse } from './replace-response'
import { answeredWatchOf } from './request-answered'
import type {
  ReadTable,
  WriteContextShape,
  WrittenRow,
} from '@/application/ports/services/write-context'
import type { Context } from 'hono'

/**
 * The request half of the write contract: the write context a write route's
 * programs see, and the two answer headers built from what they noted.
 *
 * The context is installed before the route runs (`middleware/mutation-id.ts`),
 * so everything the request commits — its own write and an automation run it
 * started — notes its rows here. Once the route has answered, the notes are
 * closed: a run still going (an answer given at once, `202`) keeps writing, and
 * its changes reach the page as change events carrying the mutation id, never
 * as a late header.
 */

const SUBMISSION = /^\/api\/forms\/[^/]+\/submissions\/?$/
const SUBMISSION_EDIT = /^\/api\/forms\/[^/]+\/submissions\/edit\/[^/]+\/?$/
const AUTOMATION_ENTRY = /^\/api\/automations\/[^/]+\/(?:webhook|trigger|form-action)\/?$/

/** A decision on a run's approval request: the run it resumes writes, so it is an entry point. */
const APPROVAL_DECISION =
  /^\/api\/automations\/runs\/[^/]+\/approvals\/[^/]+\/(?:approve|reject)\/?$/

/**
 * The writes about a person: the user directory (ban, restore, role, groups,
 * removal, sessions, invitations, access requests) and a person's own account
 * (her name, her picture, her sessions, her erasure request). Never a sign-in,
 * a sign-up or a sign-out: those change who is reading, and the page loads
 * again.
 */
const DIRECTORY =
  /^\/api\/(?:auth\/(?:admin|organization|access-requests|invite-links)\/|auth\/(?:update-user|change-email|change-password|delete-user|decline-invitation|revoke-[\w-]+)\/?$|admin\/(?:users|invitations)(?:\/|$)|account\/(?:avatar|delete)\/?$)/

/** The engine's other writes a page makes: buckets, signatures, links, automation pause and resume, shares. */
const ENGINE_WRITE =
  /^\/api\/(?:buckets\/|signatures\/|admin\/(?:buckets|links|design-system\/shares)(?:\/|$)|admin\/automations\/[^/]+\/(?:pause|resume)\/?$)/

/**
 * What a request is to the write contract: a write route, an automation entry
 * point, a write about a person (`directory`), or none of them.
 */
export type WriteContractRoute = 'write' | 'entry-point' | 'directory' | undefined

/** Whether a method writes: anything but a read or a preflight. */
const writes = (method: string): boolean => !['GET', 'HEAD', 'OPTIONS'].includes(method)

/**
 * The routes that accept a mutation id: every write under `/api/tables/` (the
 * check of an import writes nothing); a
 * form submission and the edit of one; a webhook (any method), a manual
 * trigger, a page button; a function endpoint. An automation entry point also
 * answers what its run read. The operator's timers under `/api/internal/` are
 * not a page's write routes. Read by the door and by the API reference alike.
 *
 * The engine's own write routes outside the tables accept it too. A decision on
 * an approval request is an entry point. A write to a bucket, a signature
 * request, a link, an automation's pause or a share names the app's tables it
 * changed through the tables' own write road, and none otherwise. A write about
 * a person names no table and says it is incomplete: a person shows on any
 * table holding a user field, so the page reads everything again.
 */
export const writeContractRouteOf = (method: string, path: string): WriteContractRoute => {
  const verb = method.toUpperCase()
  if (verb === 'OPTIONS') return undefined
  if (path.startsWith('/fn/') || AUTOMATION_ENTRY.test(path)) return 'entry-point'
  if (!writes(verb) || isImportCheck(verb, path)) return undefined
  if (APPROVAL_DECISION.test(path)) return 'entry-point'
  if (DIRECTORY.test(path)) return 'directory'
  return writeRoute(verb, path) ? 'write' : undefined
}

/** Whether a writing request to `path` is a write route: the tables, a form submission, the engine's own. */
const writeRoute = (verb: string, path: string): boolean =>
  path.startsWith('/api/tables/') ||
  ENGINE_WRITE.test(path) ||
  (SUBMISSION.test(path) && verb === 'POST') ||
  SUBMISSION_EDIT.test(path)

/** What a request noted while it ran. */
interface Notes {
  readonly written: readonly WrittenRow[]
  readonly read: readonly ReadTable[]
}

/** A request's notes, open until the answer is built. */
export interface RequestNotes {
  readonly context: WriteContextShape
  /** Close the notes and answer what was noted; later notes are dropped. */
  readonly close: () => Notes
}

/** The id of the session that made the request; none for a visitor. */
const writerSessionIdOf = (c: Context): string | undefined => {
  const session = getSessionContext(c)
  return session === undefined || isGuestSession(session.userId) ? undefined : session.id
}

/** Open the notes of one request carrying `mutationId` (`undefined`: none sent). */
export const openRequestNotes = (c: Context, mutationId: string | undefined): RequestNotes => {
  // The request's own buffer: one request, one fiber tree, appended to in commit order.
  const notes: { open: boolean; written: readonly WrittenRow[]; read: readonly ReadTable[] } = {
    open: true,
    written: [],
    read: [],
  }
  return {
    context: {
      mutationId,
      // A deadline that answers in the handler's place stops the writes still to commit.
      answered: answeredWatchOf(c),
      writerSessionId: () => writerSessionIdOf(c),
      noteWritten: (rows) =>
        Effect.sync(() => {
          if (notes.open) notes.written = [...notes.written, ...rows]
        }),
      noteRead: (tables) =>
        Effect.sync(() => {
          if (notes.open) notes.read = [...notes.read, ...tables]
        }),
    },
    close: () => {
      notes.open = false
      return { written: notes.written, read: notes.read }
    },
  }
}

/**
 * How the request's caller reads each table named, resolved by the tables
 * slice: at once when no database read is needed, otherwise a read to run.
 */
export type JudgeTables = (
  c: Context,
  tableNames: readonly string[]
) => TableReadJudges | (() => Promise<TableReadJudges>)

/**
 * The judges of `named`. A judgement that reads the database runs after the
 * change events the write published have been written to their open streams:
 * a stream starved behind it would carry the change after the answer naming it.
 */
const judgesOf = async (
  c: Context,
  judge: JudgeTables,
  named: readonly string[]
): Promise<TableReadJudges> => {
  if (named.length === 0) return new Map()
  const judged = judge(c, named)
  if (typeof judged !== 'function') return judged
  await new Promise((resolve) => setImmediate(resolve))
  return judged()
}

/**
 * Set one header on the answer. A response whose headers are frozen (a
 * redirect, a proxied answer) is copied first, as a mutable one.
 */
const setAnswerHeader = (c: Context, name: string, value: string): void => {
  try {
    c.res.headers.set(name, value)
  } catch {
    // Frozen headers: answer the same body and status through a copy.
    layerResponse(c, new Response(c.res.body, c.res))
    c.res.headers.set(name, value)
  }
}

/** Whether a status is a `2xx`, which always carries the receipt. */
const isSuccess = (status: number): boolean => status >= 200 && status < 300

/** Whether the answer may carry a receipt: every `2xx`, and any answer after a commit. */
const carriesReceipt = (status: number, written: readonly WrittenRow[]): boolean =>
  isSuccess(status) || written.length > 0

/**
 * Set `X-Sovrium-Wrote` (and, for an automation entry point whose run read
 * tables, `X-Sovrium-Read-Set`) on the answer `c` holds, judged by what its
 * caller reads. Absent from an answer that refused the request before writing.
 */
export const answerWriteReceipt = async (
  c: Context,
  input: {
    readonly notes: Notes
    readonly appTables: ReadonlySet<string>
    readonly entryPoint: boolean
    /** A write about a person: the receipt says it could not name every table. */
    readonly aboutPerson?: boolean
    readonly judge: JudgeTables
  }
): Promise<void> => {
  const { notes, appTables, entryPoint, judge } = input
  const { status } = c.res
  if (!carriesReceipt(status, notes.written)) return
  // Only the app's own tables: the engine's never reach an answer.
  const written: readonly ReceiptRow[] = notes.written.filter((row) => appTables.has(row.tableName))
  const reads: readonly ReadSetTable[] = entryPoint
    ? notes.read.filter((read) => appTables.has(read.tableName))
    : []
  const named = [
    ...new Set([...written.map((row) => row.tableName), ...reads.map((r) => r.tableName)]),
  ]
  const judges = await judgesOf(c, judge, named)
  // A `202` answers before the run it started ends: its later writes arrive as change events.
  const told = writeReceiptOf(written, judges, { pending: status === 202 })
  // An accepted write about a person: she shows on tables no receipt can list.
  const receipt =
    input.aboutPerson === true && isSuccess(status) ? { ...told, incomplete: true } : told
  // A refusal or a failure carries the receipt only when it names a write she
  // may see: an empty one would tell her that something she cannot see was written.
  if (isSuccess(status) || receipt.tables.length > 0) {
    setAnswerHeader(c, WRITE_RECEIPT_HEADER, JSON.stringify(receipt))
  }
  const readSet = readSetOf(reads, (tableName) => judges.has(tableName))
  if (readSet !== undefined) setAnswerHeader(c, READ_SET_HEADER, JSON.stringify(readSet))
}
