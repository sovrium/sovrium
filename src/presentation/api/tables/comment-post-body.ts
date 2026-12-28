/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import {
  quotaVerdictOf,
  readStorageRoom,
} from '@/application/use-cases/buckets/bucket-file-programs'
import { uploadReceivers } from '@/application/use-cases/buckets/upload-receiving'
import { authorizeComment } from '@/application/use-cases/tables/permissions/authorize-record-verbs'
import { isMultipartFormData } from '@/domain/kernel/format/media-type'
import { MAX_COMMENT_ATTACHMENTS } from '@/domain/models/api/tables/comments'
import { isAuthenticatedSession } from '@/domain/models/app/auth/guest-session'
import { resolveGlobalMaxFileSize } from '@/domain/models/process-env/storage/storage-file-size'
import { apiBodyLimitBytes, formBodyLimit } from '@/presentation/api/middleware/request-body-limit'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { readJsonOrMultipartBody } from '@/presentation/api/runtime/multipart-file'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import { readMultipartFormBody } from '@/presentation/api/runtime/streamed-multipart-body'
import { respondStoppedCommentPost } from './comment-attachment-responses'
import { callerRolesOnTable, notFoundResponse } from './comment-handler-shared'
import { shareGrants } from './record-share-grant'
import type { App } from '@/domain/models/app'
import type { Context, MiddlewareHandler } from 'hono'

/**
 * The body of a comment post: JSON, as always, or `multipart/form-data` when it
 * carries files (`content`, optional `parentCommentId` and `mentions`, `files`
 * repeated). Both are read to the one object the create gate judges, the files
 * kept aside.
 *
 * A comment's files are admitted like a form's uploads. Only a signed-in
 * caller who may comment on the table may attach, which the request line and
 * the session decide before a byte of the body is read: her post may be as
 * large as {@link MAX_COMMENT_ATTACHMENTS} files at the instance's file cap,
 * and is read as it arrives, each file spooled to disk, counted against the
 * cap and among the uploads in progress, so memory never holds a whole file.
 * Anyone else (signed out, a guest, a reader who may not comment) is held to
 * the API's body limit, as a post without files is.
 */

/** Room in a body for the multipart envelope around the files. */
const MULTIPART_ENVELOPE_BYTES = 64 * 1024

/** The one field a comment's files are posted under. */
const FILES_FIELD = 'files'

const isMultipart = (c: Context): boolean => isMultipartFormData(c.req.header('content-type'))

/**
 * The table a comment is posted on, when the caller may comment there, or the
 * 404 answered to her: the comment verdict (`authorizeComment`: the read, then
 * the comment, table-level grant), or a live share's comment grant on this
 * record. Read from the request line and the session alone.
 *
 * A table with an explicit `permissions` block but neither a `comment` grant
 * nor a `comments` block takes no comment; a role that reads but is not in the
 * `comment` grant is refused. Both refusals, and a missing table, are the same
 * 404 (S1). Both halves are group-aware: a bare role never matches a
 * `group:<name>` entry.
 */
export const resolveCommentableTable = (c: Context, app: App, tableName: string) => {
  const table = app.tables?.find((t) => t.name === tableName)
  if (!table) return Effect.succeed(notFoundResponse(c))
  const recordId = c.req.param('recordId') ?? ''
  if (shareGrants(c, { tableName, recordId }, 'comment')) return Effect.succeed(table)
  return Effect.map(callerRolesOnTable(c, table), (effectiveRoles) => {
    const verdict = authorizeComment(table, { effectiveRoles, allTables: app })
    return verdict._tag === 'Allowed' ? table : notFoundResponse(c)
  })
}

/**
 * Whether the caller may attach files on this table: signed in (never a
 * guest) and allowed to comment there. Decided from the session and the
 * request line, never from the body.
 */
export const mayAttachFiles = async (c: Context, app: App): Promise<boolean> => {
  const { session, tableName } = getTableContext(c)
  if (session?.userId === undefined || !isAuthenticatedSession(session.userId)) return false
  const verdict = await runOnRequest(c, resolveCommentableTable(c, app, tableName))
  return verdict._tag === 'Success' && !(verdict.success instanceof Response)
}

/** The largest body a post may carry: files at the cap for one who may attach, else the API's limit. */
export const commentPostLimitBytes = (
  env: Readonly<Record<string, string | undefined>>,
  attaches: boolean
): number => {
  const perFile = resolveGlobalMaxFileSize(env)
  return attaches && perFile !== undefined
    ? MAX_COMMENT_ATTACHMENTS * perFile + MULTIPART_ENVELOPE_BYTES
    : apiBodyLimitBytes(env)
}

/**
 * The body limit of a comment post, refused `413` before the handler reads a
 * byte: a multipart post of a caller who may attach is held to as many files
 * as a comment takes, each at the instance's cap; every other post to the
 * API's limit.
 */
export const commentPostBodyLimit =
  (app: App): MiddlewareHandler =>
  async (c, next) => {
    const attaches = isMultipart(c) && (await mayAttachFiles(c, app))
    // A writer's body sent in chunks is counted as it is read and spooled
    // (`readStreamedCommentPost`): a limit here would read it whole into memory first.
    if (attaches && !hasDeclaredLength(c)) return next()
    return formBodyLimit(commentPostLimitBytes(requestEnv(c), attaches))(c, next)
  }

/** Whether the body declares its length, and is not sent in chunks. */
const hasDeclaredLength = (c: Context): boolean =>
  c.req.header('content-length') !== undefined && c.req.header('transfer-encoding') === undefined

/** A comment post read: the fields the gate judges, and the files it carries. */
export interface CommentPost {
  readonly body: unknown
  readonly files: readonly File[]
}

/** A single `mentions` field of a form reads as a list of one, as the JSON post sends it. */
const asJsonPost = (fields: unknown): unknown => {
  if (typeof fields !== 'object' || fields === null || !('mentions' in fields)) return fields
  const { mentions } = fields as { readonly mentions: unknown }
  return { ...fields, mentions: typeof mentions === 'string' ? [mentions] : mentions }
}

/**
 * Whether a posted value is a file: a part with no name and no bytes, as a
 * form sends for a file input left empty, is none.
 */
const isPostedFile = (value: unknown): value is File =>
  value instanceof File && !(value.name === '' && value.size === 0)

/** A field's values: a repeated field collects into a list. */
const valuesOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

/** The text fields and the files of a streamed post: a file under any other name is not kept. */
export const splitStreamedPost = (fields: Readonly<Record<string, unknown>>): CommentPost => {
  const files = valuesOf(fields[FILES_FIELD]).filter(isPostedFile)
  const text = Object.entries(fields)
    .filter(([name]) => name !== FILES_FIELD)
    .map(([name, value]): readonly [string, unknown] => {
      const strings = valuesOf(value).filter((entry) => typeof entry === 'string')
      return [name, strings.length === 1 ? strings[0] : strings]
    })
  return { body: asJsonPost(Object.fromEntries(text)), files }
}

/** The spool a file arrives in could not be opened or written: the server's own failure. */
export class CommentPostReadError extends Data.TaggedError('CommentPostReadError')<{
  readonly cause: unknown
}> {}

/**
 * A post of a caller who may attach, read as it arrives: each file spooled and
 * counted against the instance's cap, the quota and the uploads in progress.
 * A read stopped on the way answers its refusal; a body that is not the
 * multipart it claims reads as none, with no file.
 */
const readStreamedCommentPost = (c: Context) =>
  Effect.gen(function* () {
    const receivers = yield* uploadReceivers
    const room = yield* readStorageRoom
    const env = requestEnv(c)
    const cap = resolveGlobalMaxFileSize(env)
    const bounds = {
      exceedsQuota: (bytes: number) => quotaVerdictOf(room, bytes).kind === 'exceeded',
      maxFiles: MAX_COMMENT_ATTACHMENTS,
      maxBodyBytes: commentPostLimitBytes(env, true),
    }
    const read = yield* Effect.tryPromise({
      try: () => readMultipartFormBody(c, () => cap, receivers, bounds),
      catch: (cause) => new CommentPostReadError({ cause }),
    })
    if (read.kind === 'read') return splitStreamedPost(read.fields)
    if (read.kind === 'unreadable') return { body: undefined, files: [] }
    return respondStoppedCommentPost(c, read, cap)
  })

/**
 * Read a comment post. `attaches` says the caller may attach files (the gate
 * decided it as {@link mayAttachFiles} did): her multipart post is streamed and
 * spooled. Any other post is within the API's body limit and read whole; a
 * body that does not parse reads as none, with no file.
 */
export const readCommentPost = (c: Context, attaches: boolean) =>
  attaches && isMultipart(c)
    ? readStreamedCommentPost(c)
    : // effect-promise: total -- a body that does not parse is read as none (`readJsonOrMultipartBody`).
      Effect.promise(async (): Promise<CommentPost> => {
        const { fields, files } = await readJsonOrMultipartBody(c, FILES_FIELD)
        const posted = files.filter(isPostedFile)
        return { body: isMultipart(c) ? asJsonPost(fields) : fields, files: posted }
      })
