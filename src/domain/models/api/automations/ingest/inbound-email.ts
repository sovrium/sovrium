/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * Received email: the relay's answer, what a run started by an `email`
 * trigger receives as `trigger.data`, and the administrator's export and
 * erasure of everything stored about one address.
 *
 * Every address here is what a message CLAIMS. `sender.verified` is the only
 * statement about who wrote it, and it is the operator's own mail server
 * speaking, never the message.
 */

/** Why an accepted message started no run. */
export const inboundEmailSkipReasonSchema = Schema.Literals([
  'duplicate',
  'auto-reply',
  'bounce',
  'own',
  'list',
  'not-addressed',
  'sender-limit',
  'daily-limit',
  'too-complex',
]).annotate({
  description:
    "Why an accepted message started no run: already received (duplicate), an automatic reply, a delivery report (bounce), the app's own mail, a mailing list, not written to a listed address, past the per-sender or the daily ceiling, or a message past the parser's bounds (too-complex)",
})

/** @public */
export type InboundEmailSkipReason = Schema.Schema.Type<typeof inboundEmailSkipReasonSchema>

/** Why an attachment was listed and not stored. */
export const inboundEmailAttachmentSkipSchema = Schema.Literals([
  'too-many',
  'too-large',
  'type-mismatch',
  'not-accepted',
]).annotate({
  description:
    'Why an attachment was not stored: past the number kept, over the size kept, bytes of another type than it claims, or a type the bucket does not accept',
})

/** The relay's answer to an accepted message (`202`). */
export const inboundEmailRelayResponseSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal('started').annotate({ description: 'The message started a run' }),
    runId: Schema.String.annotate({ description: 'The run it started' }),
  }),
  Schema.Struct({
    status: Schema.Literal('skipped').annotate({
      description: 'The message was recorded and started no run',
    }),
    reason: inboundEmailSkipReasonSchema,
  }),
]).annotate({
  identifier: 'InboundEmailRelayResponse',
  description: 'The answer to a message the relay posted and the automation accepted',
})

/** @public */
export type InboundEmailRelayResponse = Schema.Schema.Type<typeof inboundEmailRelayResponseSchema>

/** One address of a header, as written. */
export const inboundEmailAddressSchema = Schema.Struct({
  address: Schema.String.annotate({ description: 'The address, as the header writes it' }),
  name: optionalField(
    Schema.String.annotate({ description: 'The display name, decoded, when there is one' })
  ),
}).annotate({ identifier: 'InboundEmailAddress', description: 'An address and its name' })

/** One attachment of a received message. */
export const inboundEmailAttachmentSchema = Schema.Struct({
  name: Schema.String.annotate({ description: 'The file name the message gives it' }),
  contentType: Schema.String.annotate({
    description: 'Its type: the sniffed one for a stored file, else the one the message declares',
  }),
  size: Schema.Finite.annotate({ description: 'Its size in bytes' }),
  fileId: optionalField(
    Schema.String.annotate({ description: "The stored file, in the trigger's bucket" })
  ),
  skipped: optionalField(inboundEmailAttachmentSkipSchema),
}).annotate({ identifier: 'InboundEmailAttachment', description: 'One attachment' })

/** What a run started by an `email` trigger receives as `trigger.data`. */
export const inboundEmailDataSchema = Schema.Struct({
  messageId: Schema.String.annotate({ description: 'The Message-ID, without angle brackets' }),
  threadId: Schema.String.annotate({
    description:
      "The conversation: the first id of References, else In-Reply-To, else the message's own id",
  }),
  inReplyTo: optionalField(
    Schema.String.annotate({ description: 'The message this one answers, without angle brackets' })
  ),
  references: Schema.Array(Schema.String).annotate({
    description: 'The ids of References, oldest first, without angle brackets',
  }),
  from: inboundEmailAddressSchema.annotate({ description: 'The sender the message claims' }),
  sender: Schema.Struct({
    verified: Schema.Boolean.annotate({
      description:
        "true only when the operator's mail server, under the trigger's authservId, reported a DMARC pass for the sender's domain",
    }),
  }).annotate({ description: "What the operator's mail server says of the sender" }),
  to: Schema.Array(inboundEmailAddressSchema).annotate({ description: 'The To addresses' }),
  cc: Schema.Array(inboundEmailAddressSchema).annotate({ description: 'The Cc addresses' }),
  replyTo: Schema.Array(inboundEmailAddressSchema).annotate({
    description: 'The Reply-To addresses, which a step may read but never send to',
  }),
  subject: Schema.String.annotate({ description: 'The subject, decoded; empty when absent' }),
  date: looseIsoDateTime({
    description: 'The Date header, else the time the message was accepted, in ISO 8601',
  }),
  text: Schema.String.annotate({
    description: 'The plain-text part, else the text of the HTML, cut at 100,000 characters',
  }),
  truncated: Schema.Boolean.annotate({ description: 'true when text was cut' }),
  html: optionalField(
    Schema.String.annotate({
      description: 'The HTML part, sanitised, with nothing left that loads a remote resource',
    })
  ),
  attachments: Schema.Array(inboundEmailAttachmentSchema).annotate({
    description: 'Every attachment, stored or skipped',
  }),
}).annotate({ identifier: 'InboundEmailData', description: 'A received message, parsed' })

/** @public */
export type InboundEmailData = Schema.Schema.Type<typeof inboundEmailDataSchema>

/** One stored message, as the export by address and the account export list it. */
export const inboundEmailLedgerEntrySchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The ledger row' }),
  automation: Schema.String.annotate({ description: 'The automation that received it' }),
  messageId: Schema.String.annotate({ description: 'Its Message-ID' }),
  threadId: Schema.String.annotate({ description: 'Its conversation' }),
  from: Schema.String.annotate({ description: 'The sender address it claimed' }),
  subject: Schema.String.annotate({ description: 'Its subject, cut at 200 characters' }),
  size: Schema.Finite.annotate({ description: 'Its size in bytes' }),
  receivedAt: looseIsoDateTime({ description: 'When it was accepted, in ISO 8601' }),
  status: Schema.Literals(['started', 'skipped']).annotate({
    description: 'Whether it started a run',
  }),
  verified: optionalField(
    Schema.Boolean.annotate({
      description:
        "Whether the operator's mail server verified the sender's address; a row claiming the address without it may be forged",
    })
  ),
  reason: optionalField(inboundEmailSkipReasonSchema),
  runId: optionalField(Schema.String.annotate({ description: 'The run it started' })),
  attachments: Schema.Array(
    Schema.Struct({
      name: Schema.String.annotate({ description: 'The file name' }),
      contentType: Schema.String.annotate({ description: 'Its stored type' }),
      size: Schema.Finite.annotate({ description: 'Its size in bytes' }),
      fileId: Schema.String.annotate({ description: 'The stored file' }),
    })
  ).annotate({ description: 'The attachments it stored' }),
}).annotate({
  identifier: 'InboundEmailLedgerEntry',
  description: 'One received message as the ledger keeps it: never its body',
})

/**
 * The account export's `inboundEmails`: the mail the caller's VERIFIED address
 * sent, empty for an account whose address is not verified. Always written.
 */
export const accountExportInboundEmailsField = Schema.Array(inboundEmailLedgerEntrySchema).annotate(
  {
    description:
      "Every received email the app stores from the caller's verified address, oldest first, without its body",
  }
)

/** `POST /api/admin/inbound-mail/export`, administrators only: the address travels in the body, never in a URL. */
export const adminInboundEmailExportRequestSchema = Schema.Struct({
  address: Schema.String.annotate({
    description: 'The sender address whose stored messages are listed',
  }).check(Schema.isMinLength(3), Schema.isMaxLength(254)),
}).annotate({ identifier: 'AdminInboundEmailExportRequest' })

/** The answer of `POST /api/admin/inbound-mail/export`. */
export const adminInboundEmailExportResponseSchema = Schema.Struct({
  address: Schema.String.annotate({ description: 'The address asked for, lower-cased' }),
  messages: Schema.Array(inboundEmailLedgerEntrySchema).annotate({
    description: 'Every message stored from that address, oldest first',
  }),
}).annotate({
  identifier: 'AdminInboundEmailExportResponse',
  description: 'Everything the app stores about one sender address',
})

/** @public */
export type AdminInboundEmailExportResponse = Schema.Schema.Type<
  typeof adminInboundEmailExportResponseSchema
>

/** `POST /api/admin/inbound-mail/erase`, administrators only. */
export const adminInboundEmailEraseRequestSchema = Schema.Struct({
  address: Schema.String.annotate({
    description: 'The sender address whose messages, files and runs are erased',
  }).check(Schema.isMinLength(3), Schema.isMaxLength(254)),
}).annotate({ identifier: 'AdminInboundEmailEraseRequest' })

export const adminInboundEmailEraseResponseSchema = Schema.Struct({
  erased: Schema.Struct({
    messages: Schema.Finite.annotate({ description: 'Ledger rows deleted' }),
    files: Schema.Finite.annotate({ description: 'Stored attachments deleted' }),
    runs: Schema.Finite.annotate({ description: 'Runs deleted, with their steps' }),
  }).annotate({ description: 'What was hard-deleted' }),
}).annotate({
  identifier: 'AdminInboundEmailEraseResponse',
  description: 'What the erasure of one sender address deleted',
})

/** @public */
export type AdminInboundEmailEraseResponse = Schema.Schema.Type<
  typeof adminInboundEmailEraseResponseSchema
>
