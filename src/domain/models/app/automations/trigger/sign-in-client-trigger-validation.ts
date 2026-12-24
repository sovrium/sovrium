/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { describeThrough, stepWalkerOf } from '../reachable-steps-service'
import { rawTriggersOf } from '../trigger-entries-service'
import {
  privilegedStartIssue,
  type PrivilegedStartPolicy,
  type PrivilegedStartTrigger,
  type StartJudgingAppLike,
} from './privileged-start-service'

/**
 * The sign-in client steps (`auth/registerOAuthClient`,
 * `auth/rotateOAuthClientSecret`, `auth/deleteOAuthClient`) manage the
 * clients of the app's own provider, clients that skip the consent screen. So
 * an app is refused when one of them can run from a start anyone can make,
 * judged as the `email/suppress` gate judges a start
 * ({@link privilegedStartIssue}), with a webhook declaring `auth.type: public`
 * refused too.
 *
 * Every road counts: the step at any nesting (branch, loop), through an action
 * template (`$ref`), and in an automation such an automation reaches through
 * `automation/call`, directly or through further calls. Runs over the config
 * as written or as decoded. Pure.
 */

/** The three operators that manage the app's sign-in clients. */
const SIGN_IN_CLIENT_OPERATORS: ReadonlySet<string> = new Set([
  'registerOAuthClient',
  'rotateOAuthClientSecret',
  'deleteOAuthClient',
])

/** What to change, ending every webhook refusal. */
const FIX =
  'Give the webhook `auth` with a shared secret (bearer, apiKey, hmac or basic) or an admin `session`, or move the step behind an admin-only start'

const HARM = "manage the app's sign-in clients"

const POLICY: PrivilegedStartPolicy = {
  harm: HARM,
  unsignedWebhook: `needs a webhook with \`auth\`: a webhook that checks no credential would let anyone ${HARM}. ${FIX}`,
  publicWebhook: `cannot run behind a webhook with \`auth\` type 'public': anyone could ${HARM}. ${FIX}`,
}

type RawRecord = Readonly<Record<string, unknown>>

/** The operator of a sign-in client step, or `undefined` for any other step. */
const signInClientOperatorOf = (step: RawRecord): string | undefined => {
  const { operator } = step
  return step['type'] === 'auth' &&
    typeof operator === 'string' &&
    SIGN_IN_CLIENT_OPERATORS.has(operator)
    ? operator
    : undefined
}

/** A trigger entry as written, read as the judge reads one. */
const asStartTrigger = (trigger: RawRecord): PrivilegedStartTrigger => ({
  type: String(trigger['type']),
  auth: trigger['auth'],
  event: trigger['event'],
  requiredRole: trigger['requiredRole'],
  ...(typeof trigger['name'] === 'string' && { name: trigger['name'] }),
  ...(typeof trigger['table'] === 'string' && { table: trigger['table'] }),
  ...(Array.isArray(trigger['events']) && { events: trigger['events'].map(String) }),
})

/** Why the first trigger of `automation` that the judge refuses may not run the steps, or `undefined`. */
const firstStartIssue = (automation: RawRecord, app: StartJudgingAppLike): string | undefined =>
  rawTriggersOf(automation)
    .map((trigger) => privilegedStartIssue(asStartTrigger(trigger), app, POLICY))
    .find((issue) => issue !== undefined)

/**
 * The first sign-in client step a start anyone can make reaches, as a message
 * naming the automation, the step and its operator, the automations and
 * templates on the road to it, the start and what to change; or `true`.
 */
export const validateSignInClientTriggers = (
  app: StartJudgingAppLike & { readonly automations?: ReadonlyArray<unknown> }
): true | string => {
  const { automations } = app
  if (!Array.isArray(automations)) return true
  const walker = stepWalkerOf(app)
  const found = automations.filter(isRecord).flatMap((automation) => {
    const issue = firstStartIssue(automation, app)
    if (issue === undefined) return []
    return walker.fromAutomation(automation).flatMap(({ step, through }) => {
      const operator = signInClientOperatorOf(step)
      return operator === undefined
        ? []
        : [
            `Automation '${String(automation['name'])}': step '${String(step['name'] ?? '')}' (auth/${operator})${describeThrough(through)} ${issue}`,
          ]
    })
  })[0]
  return found ?? true
}
