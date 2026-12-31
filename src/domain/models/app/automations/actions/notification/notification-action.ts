/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { NotificationCreateActionSchema } from './create'
import { NotificationSmsActionSchema } from './sms'

/**
 * Notification Action — the operators on the engine's notification store.
 *
 * `create` writes in-app notifications: a recipient reads and marks hers
 * through `/api/notifications`, never through a workflow, so a run cannot mark
 * someone else's notification read. `sms` texts phone numbers through the
 * operator's SMS gateway.
 */
export const NotificationActionSchema = Schema.Union([
  NotificationCreateActionSchema,
  NotificationSmsActionSchema,
]).pipe(
  Schema.annotate({
    identifier: 'NotificationAction',
    title: 'Notification Action',
    description:
      'Send in-app notifications of a declared kind, honouring each recipient’s preferences for that kind, or text messages through the operator’s SMS gateway',
  })
)

/** @public */
export type NotificationAction = Schema.Schema.Type<typeof NotificationActionSchema>
