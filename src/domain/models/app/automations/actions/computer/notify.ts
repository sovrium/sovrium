/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'

/**
 * `computer/notify` — a notification on the screen of the computer running the
 * desktop app, shown by the desktop app and credited to Sovrium.
 *
 * Not `notification/create`: that one reaches named people inside the app and
 * is kept until read; this one reaches whoever sits at this one computer, now,
 * and is kept nowhere.
 */

/** The most characters a title holds: a longer literal is refused at load, a longer rendered title is cut. */
export const MAX_COMPUTER_NOTIFY_TITLE_LENGTH = 100

/** The most characters a rendered body holds before it is cut with an ellipsis. */
export const MAX_COMPUTER_NOTIFY_BODY_LENGTH = 500

export const ComputerNotifyActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('notify').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'notify' shows a notification on the screen of the computer running the desktop app",
    })
  ),
  props: Schema.Struct({
    title: TemplateStringSchema.pipe(
      Schema.annotate({
        description: `The notification's title, a template rendered when the step is reached. Written as plain text it holds 1 to ${String(MAX_COMPUTER_NOTIFY_TITLE_LENGTH)} characters; rendered from run data, a longer title is cut with an ellipsis and an empty one becomes the automation's name.`,
        examples: ['Invoice {{trigger.data.record.number}} paid', 'New order to prepare'],
      }),
      Schema.check(Schema.isMinLength(1))
    ),
    body: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description: `The text under the title, a template rendered when the step is reached. A rendered body over ${String(MAX_COMPUTER_NOTIFY_BODY_LENGTH)} characters is cut with an ellipsis; the step still succeeds.`,
          examples: ['{{trigger.data.record.customer}} paid {{trigger.data.record.total}} EUR.'],
        })
      )
    ),
  }).pipe(
    Schema.annotate({
      description:
        'The title and the optional body of the notification. Both may read run data, even in an automation anyone may start: they are text shown, never a place reached.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerNotifyAction',
    title: 'Computer Notify Action',
    description:
      'Show a notification on the screen of the computer running the desktop app, credited to Sovrium. Its output is { shown: true }. It is kept nowhere and reaches only that computer: to reach people inside the app, on any device, use notification/create. The desktop app limits how many one app may show in a short time (computer_rate_limited beyond). Without the desktop app it fails computer_unsupported; with computer access off, computer_unavailable.',
  })
)

/** @public */
export type ComputerNotifyAction = Schema.Schema.Type<typeof ComputerNotifyActionSchema>
