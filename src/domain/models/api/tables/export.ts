/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

// ---------------------------------------------------------------------------
// Email a view as a file: POST /api/tables/:table/export/email
// ---------------------------------------------------------------------------

/** The most addresses one send names. */
export const EMAIL_EXPORT_MAX_RECIPIENTS = 10

/** The longest message a send carries, in characters. */
export const EMAIL_EXPORT_MAX_MESSAGE_LENGTH = 2000

/**
 * One address: a single mailbox, `local@domain.tld`, with no space, no line
 * break and no control character, so it can never add a header to the mail.
 */
const SINGLE_ADDRESS =
  // eslint-disable-next-line no-control-regex -- refusing every control character in an address is the point
  /^[^\s@<>,;"\u0000-\u001F\u007F]+@[^\s@<>,;"\u0000-\u001F\u007F]+\.[^\s@<>,;"\u0000-\u001F\u007F]+$/

/**
 * The body of an email export. Each address is one mailbox; the format is the
 * file's; the view, when named, narrows the rows and columns as it does on
 * the page; the message is written as plain text.
 */
export const emailExportRequestSchema = Schema.Struct({
  to: Schema.Array(
    Schema.String.check(
      Schema.isPattern(SINGLE_ADDRESS, {
        message: 'each address must be a single email address, with no line break',
      })
    )
  )
    .check(Schema.isMinLength(1), Schema.isMaxLength(EMAIL_EXPORT_MAX_RECIPIENTS))
    .annotate({ description: 'One to ten recipient addresses' }),
  format: Schema.Literals(['csv', 'xlsx']).annotate({
    description: 'The attached file: CSV, or an Excel workbook',
  }),
  view: Schema.optional(
    Schema.String.annotate({ description: 'The id of the view whose rows and columns are sent' })
  ),
  message: Schema.optional(
    Schema.String.check(Schema.isMaxLength(EMAIL_EXPORT_MAX_MESSAGE_LENGTH)).annotate({
      description: 'A message to the recipients, written as plain text (at most 2,000 characters)',
    })
  ),
}).annotate({ identifier: 'EmailExportRequest' })

export type EmailExportRequest = Schema.Schema.Type<typeof emailExportRequestSchema>

/**
 * The answer to a send: how many addresses it went to. The addresses are not
 * repeated: the app keeps none of them.
 *
 * Used for:
 * - POST /api/tables/:tableName/export/email (200)
 */
export const emailExportResponseSchema = Schema.Struct({
  success: Schema.Literal(true),
  recipients: Schema.Int.annotate({ description: 'How many addresses the file was sent to' }),
}).annotate({
  strictKeys: true,
  title: 'sovrium:strict-keys',
  identifier: 'EmailExportSent',
})
