/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { stepsSendingToTriggerData } from '../message-taint-service'
import { rawTriggersOf } from '../trigger-entries-service'

/**
 * A webhook anyone may call, whose automation sends to a destination the
 * caller writes: the recipients of `email/send`, the address of
 * `auth/inviteUser`, the numbers of `notification/sms`, or the origin of an
 * `http` or `webhook` step, read from `trigger.data`. Anyone can then make
 * the app send there.
 *
 * A warning, at start and in `sovrium validate`, never a refusal: the
 * configuration is released, and a public form that mails its sender may be
 * exactly what its author meant.
 */

/** A webhook trigger that checks no credential: no `auth`, or `auth: { type: public }`. */
const isAnonymousWebhook = (trigger: Readonly<Record<string, unknown>>): boolean => {
  if (trigger['type'] !== 'webhook') return false
  const { auth } = trigger
  return auth === undefined || (isRecord(auth) && auth['type'] === 'public')
}

/** One warning per automation whose anonymous webhook sends where its caller says. */
export function anonymousWebhookDestinationWarnings(config: unknown): readonly string[] {
  if (!isRecord(config) || !Array.isArray(config['automations'])) return []
  return config['automations'].filter(isRecord).flatMap((automation) => {
    if (!rawTriggersOf(automation).some(isAnonymousWebhook)) return []
    const actions = Array.isArray(automation['actions']) ? automation['actions'] : []
    if (stepsSendingToTriggerData(actions).length === 0) return []
    const name = String(automation['name'] ?? '(unnamed)')
    return [
      `Automation '${name}' sends to a destination its anonymous caller writes; anyone can make the app send there. Write the destination, authenticate the webhook, or confirm this is meant.`,
    ]
  })
}
