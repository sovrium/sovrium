/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  receivedTextOf,
  withoutControlCharactersDeep,
  type MessageIds,
  type ReceivedEmail,
  type ReceivedMailbox,
} from './email-message-service'
import type { AttachmentSkip } from './email-attachment-service'

/**
 * What a run started by an email trigger receives as `trigger.data`: the
 * parsed message in the shape `inboundEmailDataSchema` publishes. Every
 * address is what the message claims; `sender.verified` is the one statement
 * about who wrote it.
 */

/** One address as a run reads it: the name only when the message gives one. */
export interface InboundEmailAddressData {
  readonly address: string
  readonly name?: string
}

/** One attachment as a run reads it: stored (with its file) or only listed. */
export interface InboundEmailAttachmentData {
  readonly name: string
  readonly contentType: string
  readonly size: number
  readonly fileId?: string
  readonly skipped?: AttachmentSkip
}

/** `trigger.data` of a run started by mail. */
export interface InboundEmailTriggerData {
  readonly messageId: string
  readonly threadId: string
  readonly inReplyTo?: string
  readonly references: readonly string[]
  readonly from: InboundEmailAddressData
  readonly sender: { readonly verified: boolean }
  readonly to: readonly InboundEmailAddressData[]
  readonly cc: readonly InboundEmailAddressData[]
  readonly replyTo: readonly InboundEmailAddressData[]
  readonly subject: string
  readonly date: string
  readonly text: string
  readonly truncated: boolean
  readonly html?: string
  readonly attachments: readonly InboundEmailAttachmentData[]
}

const addressData = (mailbox: ReceivedMailbox): InboundEmailAddressData =>
  mailbox.name === ''
    ? { address: mailbox.address }
    : { address: mailbox.address, name: mailbox.name }

/** The message's `Date` as ISO 8601, else the time it was accepted. */
const dateOf = (written: string | undefined, acceptedAt: Readonly<Date>): string => {
  const parsed = written === undefined ? Number.NaN : Date.parse(written)
  return new Date(Number.isNaN(parsed) ? acceptedAt.getTime() : parsed).toISOString()
}

/** What the trigger data is built from, besides the message. */
export interface InboundEmailDataParts {
  readonly ids: MessageIds
  readonly verified: boolean
  /** The message's HTML after `sanitizeReceivedHtml`, when it has an HTML part. */
  readonly sanitizedHtml: string | undefined
  readonly attachments: readonly InboundEmailAttachmentData[]
  readonly acceptedAt: Readonly<Date>
}

/** The run's `trigger.data` for one accepted message. */
export const buildInboundEmailData = (
  email: ReceivedEmail,
  parts: InboundEmailDataParts
): InboundEmailTriggerData => withoutControlCharactersDeep(buildData(email, parts))

/** The data before its control characters are removed. */
const buildData = (email: ReceivedEmail, parts: InboundEmailDataParts): InboundEmailTriggerData => {
  const { text, truncated } = receivedTextOf(email, parts.sanitizedHtml)
  return {
    messageId: parts.ids.messageId,
    threadId: parts.ids.threadId,
    ...(parts.ids.inReplyTo === undefined ? {} : { inReplyTo: parts.ids.inReplyTo }),
    references: parts.ids.references,
    from: addressData(email.from),
    sender: { verified: parts.verified },
    to: email.to.map(addressData),
    cc: email.cc.map(addressData),
    replyTo: email.replyTo.map(addressData),
    subject: email.subject,
    date: dateOf(email.date, parts.acceptedAt),
    text,
    truncated,
    ...(parts.sanitizedHtml === undefined ? {} : { html: parts.sanitizedHtml }),
    attachments: parts.attachments,
  }
}

/** The sender's domain, the one part of an address a log line may name. */
export const senderDomainOf = (address: string): string =>
  address.split('@').at(-1)?.toLowerCase() ?? ''
