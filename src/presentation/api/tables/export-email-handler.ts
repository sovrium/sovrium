/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/tables/:table/export/email` — a page's "Email this list" button
 * (`openEmailExport`): the sender's own export of the table, or of one of its
 * views, attached to one mail per address.
 *
 * The route exists only for a send a page declares: a page the sender may open
 * places an `openEmailExport` action naming this table, exactly this view (none
 * for none) and this format (`page-email-export-service.ts`, the reading the
 * button's render gate shares). The page is judged on the router's own session
 * reader, the one a visit to the page is judged on.
 *
 * The route rides the table chain: `401` with no session, `404` for a table
 * the caller may not read. The file is EXACTLY her export (`readExportRows`
 * as her: the table's read and `export` grants, her row rule, field
 * permissions and masks, the view's filters, sort and fields), so `404` too
 * for anyone `export` leaves out or the view does not admit, and for a view
 * that does not exist. An impersonating administrator is answered `404`: a
 * mail cannot be recalled, and its `Reply-To` would name a person who did not
 * send it. An instance that sends no mail answers `404` as well. Every `404`
 * is the one a table that does not exist answers.
 *
 * Bounds, each checked before anything is sent: one to ten single addresses of
 * at most 254 characters, a duplicate (in any case) counted once (`400`); at
 * most 2,000 characters of message (`400`); three hourly counters reserved
 * before the file is built (`429` with `Retry-After`; a send then refused for
 * its size keeps its reservation); at most `SOVRIUM_FEED_MAX_ROWS` rows
 * (`413`, never a cut file); a file of at most `SOVRIUM_EMAIL_EXPORT_MAX_BYTES`
 * (`413`), measured while it is written so a larger one is never built whole.
 */

import { Data, Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { sendExportEmail } from '@/application/use-cases/tables/send-export-email'
import { reserveEmailedAddresses } from '@/application/use-cases/tables/view-export-limits'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  emailExportRequestSchema,
  emailExportResponseSchema,
} from '@/domain/models/api/tables/export'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { pageDeclaresEmailExport } from '@/domain/models/app/pages/page-email-export-service'
import {
  distinctRecipients,
  overlongAddress,
} from '@/domain/models/app/tables/email-export-bounds-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { isOutgoingEmailConfigured } from '@/domain/models/process-env/email-transport'
import {
  parseSovriumEmailExportMaxBytes,
  parseSovriumFeedMaxRows,
} from '@/domain/models/process-env/view-exports'
import { logError } from '@/infrastructure/logging/logger'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { gateExport, readAdmittedExportRows, type ExportRows } from './export-read'
import {
  boundedUtf8,
  CSV_CONTENT_TYPE,
  csvLineStream,
  exportFileName,
  workbookBytes,
  workbookGrid,
  XLSX_CONTENT_TYPE,
} from './export-render'
import type { EmailExportRequest } from '@/domain/models/api/tables/export'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/** The router's own session reader, the one a page's `access` is judged on at render. */
export type EmailExportSessionReader = (headers: Headers) => Promise<SessionInfo | undefined>

/** The router's session reader did not answer. */
class EmailExportSessionReadError extends Data.TaggedError('EmailExportSessionReadError')<{
  readonly cause: unknown
}> {}

const tooLarge = (c: Context, message: string): Response =>
  c.json({ success: false, message, code: 'PAYLOAD_TOO_LARGE' }, 413)

const tooManyAddresses = (c: Context, retryAfterSeconds: number): Response =>
  c.json(
    { success: false, message: 'Too many addresses emailed this hour', code: 'RATE_LIMITED' },
    429,
    { 'Retry-After': String(retryAfterSeconds) }
  )

/** The `400` an address longer than the mail standards allow is answered, as a malformed one is. */
const overlongRefusal = (c: Context): Response =>
  c.json(
    {
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'to', message: 'An address holds at most 254 characters' }],
    },
    400
  )

/**
 * The workbook, refused before it is built when its text alone passes
 * `maxBytes` (a workbook stores every text once, plus its markup), and after
 * when the package does.
 */
const boundedWorkbook = (rows: ExportRows, maxBytes: number): Uint8Array | undefined => {
  const { header, cells } = workbookGrid(rows)
  let size = header.join('').length
  for (const row of cells) {
    size += row.reduce<number>((sum, cell) => sum + String(cell ?? '').length, 0)
    if (size > maxBytes) return undefined
  }
  const bytes = workbookBytes(rows)
  return bytes.length > maxBytes ? undefined : bytes
}

/** The attachment of one send, or `undefined` when it would pass the bound. */
const attachmentOf = (rows: ExportRows, format: 'csv' | 'xlsx', maxBytes: number) => {
  const content =
    format === 'csv' ? boundedUtf8(csvLineStream(rows), maxBytes) : boundedWorkbook(rows, maxBytes)
  if (content === undefined) return undefined
  return {
    filename: exportFileName(rows.table, format),
    contentType: format === 'csv' ? CSV_CONTENT_TYPE : XLSX_CONTENT_TYPE,
    content,
  }
}

/** The caller a page's `access` is judged on; a reader that cannot answer admits no page. */
const pageSessionOf = (c: Context, getSession: EmailExportSessionReader | undefined) =>
  (getSession === undefined
    ? Effect.undefined
    : Effect.tryPromise({
        try: () => getSession(c.req.raw.headers),
        catch: (cause) => new EmailExportSessionReadError({ cause }),
      })
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[email-export] the page session could not be read', cause))
    ),
    // effect-swallow: logged above; a session that cannot be read admits no
    // page, so the send answers 404 as for a page the sender may not open.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * The table and view a send names, or the 404 answering a table not declared,
 * an impersonating administrator, an instance that sends no mail, and a view
 * the table does not declare.
 */
const sendTarget = (c: Context, app: App, body: EmailExportRequest) => {
  const { session, tableName } = getTableContext(c)
  const table = app.tables?.find((t) => t.name === tableName)
  if (table === undefined || session.impersonatedBy) return notFound(c)
  if (!isOutgoingEmailConfigured(requestEnv(c))) return notFound(c)
  const view = body.view === undefined ? undefined : findViewByKey(table.views, body.view)
  if (body.view !== undefined && view === undefined) return notFound(c)
  return { table, view }
}

/** {@link sendTarget}, then the 404 answering a send no page the sender may open declares. */
const sendGate = (
  c: Context,
  app: App,
  body: EmailExportRequest,
  getSession: EmailExportSessionReader | undefined
) =>
  Effect.gen(function* () {
    const target = sendTarget(c, app, body)
    if (target instanceof Response) return target
    const { session } = getTableContext(c)
    const pageSession = yield* pageSessionOf(c, getSession)
    if (pageSession === undefined || pageSession.userId !== session.userId) return notFound(c)
    const send = {
      tableName: target.table.name,
      viewId: target.view === undefined ? undefined : String(target.view.id),
      format: body.format,
    }
    return pageDeclaresEmailExport(app, send, pageSession) ? target : notFound(c)
  })

/**
 * Reserve the send's addresses: the `429` refusing it, else its distinct
 * recipients. Called once the send is admitted and before its rows are read,
 * so a sender past her bound costs no read, and a send later refused (for its
 * rows or its size) keeps its reservation.
 */
const reserveSend = Effect.fn('tables.reserve-email-export-send')(function* (
  c: Context,
  body: EmailExportRequest
) {
  const { session } = getTableContext(c)
  const recipients = distinctRecipients(body.to)
  const verdict = yield* reserveEmailedAddresses(session.userId, recipients)
  return verdict.reserved ? recipients : tooManyAddresses(c, verdict.retryAfterSeconds)
})

/**
 * The send's reservation, then its read, in that order: a refused reservation
 * (its `429`) is answered without a row read. Each step is handed in, so the
 * order is the one thing this owns.
 */
export const reserveThenRead = <A, E, R1, R2>(
  reserve: Effect.Effect<readonly string[] | Response, never, R1>,
  read: Effect.Effect<A, E, R2>
): Effect.Effect<
  Response | { readonly recipients: readonly string[]; readonly read: A },
  E,
  R1 | R2
> =>
  Effect.gen(function* () {
    const recipients = yield* reserve
    if (recipients instanceof Response) return recipients
    return { recipients, read: yield* read }
  })

/** Bound the send's file: the `413` refusing it, else its attachment. */
const boundedAttachment = (c: Context, read: ExportRows, body: EmailExportRequest) => {
  if (read.truncated) {
    return tooLarge(c, 'The view holds more rows than this instance emails; narrow it first')
  }
  const attachment = attachmentOf(read, body.format, parseSovriumEmailExportMaxBytes(requestEnv(c)))
  return (
    attachment ??
    tooLarge(c, 'The file is larger than this instance emails; narrow the view or download it')
  )
}

/** Gate, reserve, read, bound and send, as one program. */
const emailExportResponse = (
  c: Context,
  app: App,
  body: EmailExportRequest,
  getSession: EmailExportSessionReader | undefined
) =>
  Effect.gen(function* () {
    const { session, userRole, userGroups } = getTableContext(c)
    const gated = yield* sendGate(c, app, body, getSession)
    if (gated instanceof Response) return gated
    const { table, view } = gated
    const reader = { session, userRole, userGroups }
    const maxRows = parseSovriumFeedMaxRows(yield* ProcessEnv)
    const ask = { c, app, table, view, reader, maxRows }
    const admitted = yield* gateExport(ask)
    if (admitted instanceof Response) return notFound(c)
    const reserved = yield* reserveThenRead(
      reserveSend(c, body),
      readAdmittedExportRows(ask, admitted)
    )
    if (reserved instanceof Response) return reserved
    const { recipients, read } = reserved
    if (read instanceof Response) return notFound(c)
    const attachment = boundedAttachment(c, read, body)
    if (attachment instanceof Response) return attachment

    const sent = yield* sendExportEmail({
      app,
      table,
      senderUserId: session.userId,
      viewId: view === undefined ? undefined : String(view.id),
      format: body.format,
      recipients,
      message: body.message,
      attachment,
      databaseName: sanitizeTableName(table.name),
    })
    return shapedJson(c, { success: true, recipients: sent }, emailExportResponseSchema)
  })

export async function handleEmailExport(
  c: Context,
  app: App,
  getSession?: EmailExportSessionReader
): Promise<Response> {
  // A visitor with no account (an app with no auth) has no address to reply
  // to: answered as a table that does not exist, before her body is read.
  if (isGuestSession(getTableContext(c).session.userId)) return notFound(c)
  const body = await validateRequest(c, emailExportRequestSchema)
  if (!body.success) return body.response
  if (overlongAddress(body.data.to) !== undefined) return overlongRefusal(c)
  return runHandlerEffect(c, answerFailures(c, emailExportResponse(c, app, body.data, getSession)))
}
