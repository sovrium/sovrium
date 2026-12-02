/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The inbound-mail adapter: the one home of `postal-mime`.
 *
 * It reads the raw bytes the operator's mail server relays into the decoded,
 * bounded {@link ReceivedEmail} the rest of the engine works from. The parser
 * is pure JavaScript over the bytes it is handed: it opens no connection and
 * evaluates nothing, and every structure it builds is capped below (headers,
 * parts, nesting; a forwarded message stays an attachment and is never parsed
 * in turn). A message it cannot read is a typed failure, never a throw.
 */

import { Effect, Layer } from 'effect'
import PostalMime, { type Address, type Email } from 'postal-mime'
import {
  InboundMailNotAMessage,
  InboundMailParser,
  InboundMailTooComplex,
} from '@/application/ports/services/inbound-mail-parser'
import type {
  ReceivedAttachment,
  ReceivedEmail,
  ReceivedMailbox,
} from '@/domain/models/app/automations/trigger/email-message-service'

/** The parser's own bounds, far below its defaults: a message is a stranger's. */
const PARSE_LIMITS = {
  maxHeadersSize: 256 * 1024,
  maxPartCount: 500,
  maxNestingDepth: 32,
  forceRfc822Attachments: true,
  attachmentEncoding: 'arraybuffer',
} as const

/** The parser's codes for a message past its bounds. */
const PAST_BOUNDS: ReadonlySet<string> = new Set([
  'EMAXNESTINGDEPTH',
  'EMAXHEADERSIZE',
  'EMAXPARTCOUNT',
  'EMAXFORWARDEDADDRESSES',
])

const isPastBounds = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  PAST_BOUNDS.has(String((error as { readonly code?: unknown }).code))

/** Every mailbox of an address list, a group's members included. */
const mailboxesOf = (addresses: readonly Address[] | undefined): readonly ReceivedMailbox[] =>
  (addresses ?? []).flatMap((entry): readonly ReceivedMailbox[] =>
    entry.group === undefined
      ? entry.address === '' || entry.address === undefined
        ? []
        : [{ address: entry.address, name: entry.name }]
      : mailboxesOf(entry.group)
  )

/** The bytes of an attachment, whatever form the parser handed them in. */
const bytesOf = (content: ArrayBuffer | Uint8Array | string): Uint8Array =>
  typeof content === 'string'
    ? new TextEncoder().encode(content)
    : content instanceof Uint8Array
      ? content
      : new Uint8Array(content)

const attachmentsOf = (email: Email): readonly ReceivedAttachment[] =>
  email.attachments.map((attachment, index) => ({
    name: attachment.filename ?? `attachment-${String(index + 1)}`,
    contentType: attachment.mimeType,
    bytes: bytesOf(attachment.content),
  }))

/** The parsed message, or why the bytes are not one. */
const toReceivedEmail = (email: Email): ReceivedEmail | InboundMailNotAMessage => {
  const from = mailboxesOf(email.from === undefined ? undefined : [email.from])[0]
  if (email.headers.length === 0 || from === undefined) {
    return new InboundMailNotAMessage({ reason: 'no header block or no From address' })
  }
  return {
    headers: email.headers.map((header) => ({ key: header.key, value: header.value })),
    from,
    to: mailboxesOf(email.to),
    cc: mailboxesOf(email.cc),
    replyTo: mailboxesOf(email.replyTo),
    subject: email.subject ?? '',
    messageId: email.messageId,
    inReplyTo: email.inReplyTo,
    references: email.references,
    date: email.date,
    text: email.text,
    html: email.html,
    attachments: attachmentsOf(email),
  }
}

const parse = (bytes: Uint8Array, maxBytes: number) =>
  bytes.byteLength > maxBytes
    ? Effect.fail(new InboundMailNotAMessage({ reason: 'larger than the bound it was read under' }))
    : Effect.tryPromise({
        try: () => PostalMime.parse(bytes, PARSE_LIMITS),
        catch: (error) =>
          isPastBounds(error)
            ? new InboundMailTooComplex({ reason: 'past the parser bounds' })
            : new InboundMailNotAMessage({ reason: 'the bytes do not parse as a message' }),
      }).pipe(
        Effect.flatMap((email) => {
          const received = toReceivedEmail(email)
          return received instanceof InboundMailNotAMessage
            ? Effect.fail(received)
            : Effect.succeed(received)
        }),
        Effect.withSpan('email.parse-inbound-message', {
          attributes: { 'email.size_bytes': bytes.byteLength },
        })
      )

export const InboundMailParserLive = Layer.succeed(
  InboundMailParser,
  InboundMailParser.of({ parse })
)
