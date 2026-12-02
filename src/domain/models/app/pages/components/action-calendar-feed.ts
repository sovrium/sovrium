/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionResponseSchema } from './action-response'

/**
 * Calendar Feed Action
 *
 * The "subscribe in my calendar" button of a table that publishes a
 * `calendarFeed`. A press makes the signed-in reader's own feed address for
 * the table, as a `webcal://` address, and copies it to her clipboard; she
 * pastes it into her calendar app, which keeps polling it. The address is
 * made on the press, never while the page is drawn, so it never reaches the
 * page's HTML or data, and a page view never replaces an address she already
 * subscribed with. Each press makes a new address and the previous one stops
 * answering.
 *
 * The button is drawn only for a signed-in reader who may hold the table's
 * feed (she may read the table); a visitor and any other reader get no
 * button.
 *
 * @example
 * ```yaml
 * type: button
 * content: Subscribe in my calendar
 * action:
 *   type: calendarFeed
 *   table: events
 *   onSuccess: { toast: { message: Address copied. Paste it in your calendar app. } }
 * ```
 */
export const CalendarFeedActionSchema = Schema.Struct({
  type: Schema.Literal('calendarFeed').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  table: Schema.String.pipe(
    Schema.annotate({
      description:
        'The table whose calendar feed the reader subscribes to. It must declare a `calendarFeed`.',
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  /** What follows a copied address, typically a toast. */
  onSuccess: Schema.optional(ActionResponseSchema),
  /** What follows a press that could not make or copy the address. */
  onError: Schema.optional(ActionResponseSchema),
}).annotate({
  identifier: 'CalendarFeedAction',
  title: 'Calendar Feed Action',
  description:
    "Makes the signed-in reader's own calendar feed address for a table and copies it to her clipboard, to paste into her calendar app. Each press replaces her previous address.",
})

/** @public */
export type CalendarFeedAction = Schema.Schema.Type<typeof CalendarFeedActionSchema>
