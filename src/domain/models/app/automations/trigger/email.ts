/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TriggerHistorySchema } from './trigger-history'
import { TriggerNameSchema } from './trigger-name'

/**
 * Email Trigger
 *
 * Starts a run from each message a mail address receives. The operator's own
 * mail server keeps receiving the mail; Sovrium reads it, from a relay that
 * posts each message unchanged as raw bytes.
 *
 * A message is untrusted input: its addresses are claims, its HTML is
 * sanitised and stripped of every remote reference, its attachments are
 * bounded and typed, and an agent acting on it waits for a person before any
 * write or outbound call.
 *
 * Trigger data context:
 * - {{trigger.data.messageId}}, {{trigger.data.threadId}}, {{trigger.data.inReplyTo}}, {{trigger.data.references}}
 * - {{trigger.data.from.address}}, {{trigger.data.from.name}}, {{trigger.data.sender.verified}}
 * - {{trigger.data.to}}, {{trigger.data.cc}}, {{trigger.data.replyTo}}
 * - {{trigger.data.subject}}, {{trigger.data.date}}
 * - {{trigger.data.text}}, {{trigger.data.truncated}}, {{trigger.data.html}}
 * - {{trigger.data.attachments}}
 */

/** A positive whole number between two bounds, with its default named for the manual. */
const boundedCount = (description: string, defaultNote: string, maximum: number, minimum = 1) =>
  Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({ description, defaultNote }),
      Schema.check(Schema.isInt(), Schema.isBetween({ minimum, maximum }))
    )
  )

/** Where messages come from: the operator's mail server posting each one it receives. */
export const EmailRelaySourceSchema = Schema.Struct({
  type: Schema.Literal('relay').pipe(
    Schema.annotate({
      description:
        "Constant value 'relay': the operator's mail server posts each message it receives, unchanged, to POST /api/automations/{name}/email",
    })
  ),
  token: Schema.String.pipe(
    Schema.annotate({
      description:
        'The secret the mail server sends as Authorization: Bearer <token>, as $env.NAME. A request without it, or with another value, is answered the 404 an automation the app does not declare receives.',
      examples: ['$env.INBOUND_MAIL_TOKEN'],
    }),
    Schema.check(
      Schema.isPattern(/^\$env\.[A-Z][A-Z0-9_]*$/, {
        message:
          'an email relay token must be an $env. reference (e.g. $env.INBOUND_MAIL_TOKEN), never a literal: the config file is committed and mirrored',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'EmailRelaySource',
    title: 'Email Relay Source',
    description:
      'Messages posted by the mail server that receives them, as message/rfc822, with a bearer token read from the environment',
  })
)

/** @public */
export type EmailRelaySource = Schema.Schema.Type<typeof EmailRelaySourceSchema>

/** How many attachments of one message are kept. The sizes and the sender and daily ceilings are the engine's. */
export const EmailTriggerLimitsSchema = Schema.Struct({
  attachments: boundedCount(
    'How many attachments of one message are kept (20 at most). The ones past it are listed as skipped and not stored.',
    '10',
    20,
    0
  ),
}).pipe(
  Schema.annotate({
    identifier: 'EmailTriggerLimits',
    title: 'Email Trigger Limits',
    description:
      "How many attachments of one message are kept. The largest message and attachment are the operator's (`SOVRIUM_EMAIL_INBOUND_MAX_BYTES`, `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES`); a sender starts at most 20 runs an hour and an automation 500 a day.",
  })
)

/** @public */
export type EmailTriggerLimits = Schema.Schema.Type<typeof EmailTriggerLimitsSchema>

export const EmailTriggerSchema = Schema.Struct({
  type: Schema.Literal('email').pipe(
    Schema.annotate({
      description: "Constant value 'email' for type discrimination in discriminated unions",
    })
  ),

  /** Name of this trigger within its automation (defaults to its type) */
  name: Schema.optional(TriggerNameSchema),

  /** How much of a run this trigger starts is kept once it ends (defaults to `full`) */
  history: Schema.optional(TriggerHistorySchema),

  source: EmailRelaySourceSchema,

  to: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({ description: 'An address the message must be written to' }),
        Schema.check(Schema.isMinLength(3), Schema.isMaxLength(254))
      )
    ).pipe(
      Schema.annotate({
        description:
          'Only messages naming one of these addresses in To or Cc start a run, compared without case; the others are recorded as skipped, not addressed. Every message starts a run when it is left out.',
        examples: [['support@atelier-marceau.example']],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20))
    )
  ),

  lists: Schema.optional(
    Schema.Literals(['ignore', 'accept']).pipe(
      Schema.annotate({
        description:
          "Whether a mailing-list message (a List-Id header, or Precedence bulk, list or junk) starts a run. ignore records it as skipped; accept runs it. Auto-replies, bounces and the app's own mail never start a run, whatever this says.",
        defaultNote: 'ignore',
      })
    )
  ),

  limits: Schema.optional(EmailTriggerLimitsSchema),

  attachments: Schema.optional(
    Schema.Struct({
      bucket: Schema.String.pipe(
        Schema.annotate({
          description:
            'The declared bucket attachments are stored in, a name from `buckets`. Only an attachment within the limits, whose bytes are of the type it claims and that the bucket accepts, is stored; each stored one carries its fileId.',
          examples: ['inbound'],
        }),
        Schema.check(Schema.isMinLength(1), Schema.isMaxLength(100))
      ),
    }).pipe(
      Schema.annotate({
        description:
          'Where attachments are stored. Left out, every attachment is listed with its name, type and size, and none is stored.',
      })
    )
  ),

  authservId: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "The name the operator's own mail server writes in the Authentication-Results headers it adds. The sender is verified only when the topmost such header under this name reports dmarc=pass for the sender's domain; the server must remove headers under its name arriving from outside. Left out, no sender is verified.",
        examples: ['mx.atelier-marceau.example'],
      }),
      Schema.check(Schema.isPattern(/^[A-Za-z0-9.-]{1,253}$/))
    )
  ),

  retentionDays: boundedCount(
    'How many days a received message is remembered (1 to 365). Past it, its ledger row, the attachments it stored and the runs it started are deleted.',
    '30',
    365
  ),

  agentAllow: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({ description: 'An agent action, in type.operator form' }),
        Schema.check(Schema.isPattern(/^[a-z]+\.[A-Za-z]+$/))
      )
    ).pipe(
      Schema.annotate({
        description:
          'The actions an agent may run at once in a run this trigger started: record.create and record.update only. Every other write and every outbound call of an agent acting on mail waits for a person, whatever its approval mode.',
        examples: [['record.create']],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'EmailTrigger',
    title: 'Email Trigger',
    description:
      "Start an automation from each received email, posted unchanged by the operator's mail server. The run receives the parsed sender, recipients, subject, text, sanitised HTML and attachments. Auto-replies, bounces and the app's own mail never start a run, a sender's address authorises nothing, and an agent acting on a message waits for a person before it writes or sends.",
  })
)

/** @public */
export type EmailTrigger = Schema.Schema.Type<typeof EmailTriggerSchema>
