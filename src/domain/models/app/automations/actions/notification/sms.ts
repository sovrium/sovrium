/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'

/** The most recipients one `sms` step may text. */
export const MAX_SMS_RECIPIENTS = 10

/**
 * Notification SMS Action (type: notification, operator: sms)
 *
 * Text one message to each number of `to` through the SMS gateway the operator
 * configures in the environment (`SMS_GATEWAY_URL`), under the hourly ceiling
 * per automation (`SOVRIUM_AUTOMATION_SMS_PER_HOUR`). The numbers and the text
 * are rendered when the step runs; a bad one fails the step, naming its
 * position, never its value.
 */
export const NotificationSmsActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('notification').pipe(
    Schema.annotate({
      description: "Constant value 'notification' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('sms').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'notification' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    to: Schema.Union([
      TemplateStringSchema.pipe(
        Schema.annotate({
          description:
            "One phone number in international form, or a template rendering to one or to a list of them, such as '{{trigger.record.phone}}'",
        })
      ),
      Schema.Array(TemplateStringSchema).pipe(
        Schema.annotate({
          description: 'A list of phone numbers, each a template; at most 10',
        }),
        Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SMS_RECIPIENTS))
      ),
    ]).pipe(
      Schema.annotate({
        description:
          'Who receives the message: at most 10 numbers, each "+" followed by 8 to 15 digits once rendered. A number not in that form fails the step, named by its position.',
        examples: ['{{trigger.record.phone}}', '+33612345678'],
      })
    ),
    body: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'The text of the message, a template rendering to 1 to 1600 characters. Line feeds are kept; any other control character fails the step.',
        examples: ['Your order {{trigger.record.reference}} has shipped.'],
      })
    ),
  }).annotate({
    description: 'The numbers to text and the message they receive.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'NotificationSmsAction',
    title: 'Notification SMS Action',
    description:
      'Send a text message through the SMS gateway the operator configures, under an hourly ceiling per automation',
  })
)

/** @public */
export type NotificationSmsAction = Schema.Schema.Type<typeof NotificationSmsActionSchema>
