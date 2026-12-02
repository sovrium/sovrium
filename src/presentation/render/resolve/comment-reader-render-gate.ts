/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page's reader of a table's comments, judged by the comments API's own rule
 * (`comment-rights-service.ts`, which the API's gates call too): whether she
 * reads them (`permissions.readComments`) and whether she may post in them
 * (`permissions.comment`, the guest carve-out, the moderation setting). Her
 * roles are the API's: her account role, her groups and, on a table with
 * row-level rules, her assignment roles, which the page's session already
 * carries (`effectiveRoles`, read once per request). On a table that names its
 * comment readers, a reader outside them is drawn no comment thread, no count,
 * no Comments tab and no reply summary, as the API answers her no thread; a
 * reader who reads but may not post is drawn the thread with no comment box and
 * no Reply, as the API refuses her post. Every surface asks
 * {@link commentRightsOf}.
 */

import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import {
  callerReaderFromSession,
  effectiveRolesOnTable,
} from '@/domain/models/app/tables/caller-record-gate-service'
import {
  commentRightsFor,
  type CommentCaller,
  type CommentRights,
} from '@/domain/models/app/tables/comment-rights-service'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

export type { CommentRights } from '@/domain/models/app/tables/comment-rights-service'

type Table = NonNullable<App['tables']>[number]

/** The page's reader as the comments API judges her on `table`. */
const commentCallerOf = (
  table: Table,
  app: App,
  session: SessionInfo | undefined
): CommentCaller => {
  const reader = callerReaderFromSession(session, app)
  if (reader !== undefined) {
    return { kind: 'signed-in', roles: effectiveRolesOnTable(table, reader) }
  }
  return servesNoAuthVisitor(app)
    ? { kind: 'open-app', roles: [GUEST_USER_ID] }
    : { kind: 'visitor', roles: [SIGNED_OUT_VISITOR_ROLE] }
}

/** The reader's comment rights on `table` — the one judgement every surface draws by. */
export const commentRightsOf = (
  table: Table,
  app: App,
  session: SessionInfo | undefined
): CommentRights =>
  commentRightsFor(
    table,
    { gate: app, tables: app.tables ?? [] },
    commentCallerOf(table, app, session)
  )

/** Whether this page reader reads the comments on the table's records. */
export const sessionReadsComments = (
  table: Table,
  app: App,
  session: SessionInfo | undefined
): boolean => commentRightsOf(table, app, session).canReadComments

/** The key a page's `comments` component carries the reader's write right under. */
export const COMMENT_RIGHTS_KEY = '_commentRights'

/**
 * Whether the reader may write, as the page pass stamped a `comments`
 * component's props; `undefined` for one it did not stamp.
 */
export const stampedCanComment = (
  props: Readonly<Record<string, unknown>> | undefined
): boolean | undefined => {
  const stamp = props?.[COMMENT_RIGHTS_KEY] as { readonly canComment?: unknown } | undefined
  return typeof stamp?.canComment === 'boolean' ? stamp.canComment : undefined
}

/**
 * The reader a page's data reader judges by: her session as it stands, or —
 * where the session the page will overlay with her assignment roles is not
 * built yet — the promise of it, asked only when a summary is read.
 */
export type CommentReader = SessionInfo | undefined | (() => Promise<SessionInfo | undefined>)

const readerOf = async (reader: CommentReader): Promise<SessionInfo | undefined> =>
  typeof reader === 'function' ? reader() : reader

/**
 * The page's data reader with the reply summaries of a table kept out for a
 * reader outside its comment readers: she is drawn no count, no replier and
 * no date of a thread she may not read. A summary she is drawn says whether
 * she may write in the thread it opens (`canComment`). She is judged with her
 * assignment roles, as on every other comment surface.
 */
export const withCommentReadersApplied = (
  db: DataSourceDb,
  app: App,
  reader: CommentReader
): DataSourceDb => {
  const read = db.readCommentSummaries
  if (read === undefined) return db
  return {
    ...db,
    readCommentSummaries: async (table, recordIds) => {
      const declared = app.tables?.find((candidate) => candidate.name === table.name)
      if (declared === undefined) return read(table, recordIds)
      const rights = commentRightsOf(declared, app, await readerOf(reader))
      if (!rights.canReadComments) return new Map()
      const summaries = await read(table, recordIds)
      return new Map(
        [...summaries].map(([id, facts]) => [id, { ...facts, canComment: rights.canComment }])
      )
    },
  }
}
