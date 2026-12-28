/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Trigger } from '.'
import type { WebhookTrigger } from './webhook'

/** The schemes whose caller proves a secret of the webhook itself, never who she is. */
const SECRET_SCHEMES: ReadonlySet<string> = new Set(['bearer', 'apiKey', 'basic', 'hmac'])

/**
 * Whether a call the webhook admitted proved its secret: a `session` proves
 * who is calling, and an open webhook proves nothing.
 */
export const webhookProvesSecret = (trigger: Pick<WebhookTrigger, 'auth'>): boolean =>
  trigger.auth !== undefined && SECRET_SCHEMES.has(trigger.auth.type)

/**
 * Whether a run this trigger starts is the operator's own work: nobody else
 * holds the clock of a schedule, or the secret of a webhook asking for one.
 */
export const startsForOperator = (trigger: Trigger): boolean =>
  trigger.type === 'cron' || (trigger.type === 'webhook' && webhookProvesSecret(trigger))
