/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A received message, read from its raw bytes.
 *
 * The bytes are the operator's mail server's, unchanged, and a stranger wrote
 * them: the parser reads no more than it is handed (the handler stops the body
 * at the operator's `SOVRIUM_EMAIL_INBOUND_MAX_BYTES`), opens no connection and runs
 * nothing a message carries. Bytes that are not a message (no header block,
 * no `From`) fail with {@link InboundMailNotAMessage}, never with a throw.
 */

import { Context, Data, type Effect } from 'effect'
import type { ReceivedEmail } from '@/domain/models/app/automations/trigger/email-message-service'

/** The bytes are not an email message. */
export class InboundMailNotAMessage extends Data.TaggedError('InboundMailNotAMessage')<{
  /** Why, in the operator's words; never a value of the message. */
  readonly reason: string
}> {}

/** The message is past the parser's bounds (its parts, its nesting, its headers). */
export class InboundMailTooComplex extends Data.TaggedError('InboundMailTooComplex')<{
  readonly reason: string
}> {}

export class InboundMailParser extends Context.Service<
  InboundMailParser,
  {
    /** Read `bytes` (at most `maxBytes` of them) as one message. */
    readonly parse: (
      bytes: Uint8Array,
      maxBytes: number
    ) => Effect.Effect<ReceivedEmail, InboundMailNotAMessage | InboundMailTooComplex>
  }
>()('InboundMailParser') {}
