/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Email one person's export of a table (or of one of its views) as a file.
 *
 * The file is built by the route from the sender's own export; this program
 * only carries it: one mail per address, from the instance's sender address,
 * `Reply-To` the sender's own account address once that address is verified
 * (an address nobody proved is never put in a header), so no recipient learns
 * who else received it and nobody is sent mail "from" her. Her message is
 * plain text, HTML-escaped in the HTML part. The subject names her (cut to 100
 * characters) and the table and nothing a caller typed, line breaks removed,
 * at most 200 characters.
 *
 * One audit entry, `records.export.emailed`, names her, the table, the view,
 * the format and the NUMBER of addresses. The addresses themselves are kept
 * nowhere: a third party's address is not the app's to keep.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { EmailSender, type EmailAttachment } from '@/application/ports/services/email-sender'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { resolveActor } from '@/application/use-cases/admin/resolve-actor'
import { escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import {
  capCharacters,
  EMAIL_EXPORT_MAX_SENDER_NAME_LENGTH,
  EMAIL_EXPORT_MAX_SUBJECT_LENGTH,
} from '@/domain/models/app/tables/email-export-bounds-service'
import { tableLabelPlural } from '@/domain/models/app/tables/table-display-name-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App, Table } from '@/domain/models/app'

/** One send, past every gate: who sends what to whom. */
export interface ExportEmailInput {
  readonly app: App
  readonly table: Table
  readonly senderUserId: string
  readonly viewId: string | undefined
  readonly format: 'csv' | 'xlsx'
  readonly recipients: readonly string[]
  readonly message: string | undefined
  readonly attachment: EmailAttachment
  /** The table's database name, which the audit entry and the file are named after. */
  readonly databaseName: string
}

/** Every line break and control character as a space, for a header's value. */
// eslint-disable-next-line no-control-regex -- a subject must hold no control character
const oneLine = (text: string): string => text.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim()

/** The table's name as a reader sees it: its plural label, else its name. */
const tableWords = (table: Table): string => {
  const label = tableLabelPlural(table)
  return label.startsWith('$t:') ? table.name : label
}

/** The subject: "<sender> sent you <table>", one line, the name cut to 100 characters and the whole to 200. */
export const exportEmailSubject = (senderName: string, table: Table): string =>
  capCharacters(
    oneLine(
      `${capCharacters(oneLine(senderName), EMAIL_EXPORT_MAX_SENDER_NAME_LENGTH)} sent you ${tableWords(table)}`
    ),
    EMAIL_EXPORT_MAX_SUBJECT_LENGTH
  )

/** The plain-text part: her message, then a line naming the file. */
export const exportEmailText = (message: string | undefined, fileName: string): string =>
  [message?.trim() ?? '', `Attached: ${fileName}`].filter((line) => line !== '').join('\n\n')

/** The HTML part: the same words, every one escaped. */
export const exportEmailHtml = (message: string | undefined, fileName: string): string =>
  exportEmailText(message, fileName)
    .split('\n\n')
    .map((paragraph) => `<p>${escapeHtmlText(paragraph).replaceAll('\n', '<br>')}</p>`)
    .join('')

/** The audit entry of one send: who, which table and view, which format, how many addresses. */
const auditSend = (input: ExportEmailInput, succeeded: boolean) =>
  resolveActor(input.senderUserId).pipe(
    Effect.flatMap((actor) =>
      emitAuditEvent({
        action: AUDIT_ACTIONS.RECORDS_EXPORT_EMAILED,
        actor,
        resourceId: input.databaseName,
        resourceName: input.databaseName,
        severity: 'info',
        result: succeeded ? 'success' : 'failure',
        metadata: {
          table: input.databaseName,
          view: input.viewId ?? null,
          format: input.format,
          recipients: input.recipients.length,
        },
      })
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[export-email] the send could not be audited', cause))
    ),
    // effect-swallow: the mail is already sent; a missing audit row is logged, never a second send.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * Send the file to every address and audit the send. Answers how many mails
 * the transport took; a refused mail is logged by count, never by address.
 */
export const sendExportEmail = Effect.fn('tables.send-export-email')(function* (
  input: ExportEmailInput
) {
  const auth = yield* AuthRepository
  const contact = yield* auth.findUserContactById(input.senderUserId)
  const verified = (yield* auth.findUserRole(input.senderUserId))?.emailVerified === true
  const replyTo = contact?.email !== undefined && verified ? [contact.email] : undefined
  const senderName = contact?.name.trim() || contact?.email || 'Someone'
  const mail = yield* EmailSender
  const fileName = input.attachment.filename
  const sends = yield* Effect.forEach(
    input.recipients,
    (to) =>
      Effect.result(
        mail.send({
          to,
          subject: exportEmailSubject(senderName, input.table),
          text: exportEmailText(input.message, fileName),
          html: exportEmailHtml(input.message, fileName),
          fromName: mailDisplayNameOf(input.app),
          ...(replyTo === undefined ? {} : { replyTo }),
          attachments: [input.attachment],
        })
      ),
    { concurrency: 1 }
  )
  const sent = sends.filter((send) => send._tag === 'Success').length
  if (sent < sends.length) {
    logError(
      `[export-email] ${String(sends.length - sent)} of ${String(sends.length)} mails were refused by the transport`
    )
  }
  yield* auditSend(input, sent > 0)
  return sent
})
