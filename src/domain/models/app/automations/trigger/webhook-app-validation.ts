/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { validateEmailSuppressTriggers } from './email-suppress-trigger-validation'
import { validateEmailTriggers } from './email-trigger-validation'
import { validateSignInClientTriggers } from './sign-in-client-trigger-validation'
import { validateRevealWriteOnly, validateWebhookRunAs } from './trigger-reveal-validation'
import { validateFunctionEndpoints } from './webhook-function-validation'
import { validateSessionWebhookAuth } from './webhook-session-validation'
import { validateTelemetryProjectReferences } from './webhook-telemetry-validation'

type WebhookAppLike = Parameters<typeof validateSessionWebhookAuth>[0] &
  Parameters<typeof validateRevealWriteOnly>[0] &
  Parameters<typeof validateTelemetryProjectReferences>[0] &
  Parameters<typeof validateEmailSuppressTriggers>[0] &
  Parameters<typeof validateSignInClientTriggers>[0] &
  Parameters<typeof validateFunctionEndpoints>[0] &
  Parameters<typeof validateEmailTriggers>[0]

/**
 * The webhook-trigger rules that need the whole app — its `auth` block, its
 * tables and their fields — in the order they are reported: a session webhook
 * needs auth, `revealWriteOnly` and `runAs: 'system'` need a machine caller (the
 * former write-only fields too), a `projectKey` needs its table, and an
 * `email/suppress` step needs a signed or admin-only caller, and so does a
 * sign-in client step (`sign-in-client-trigger-validation.ts`), and a function
 * endpoint (a webhook with a `path`) follows its own rules; then the email
 * trigger's rules that read the app (`email-trigger-validation.ts`), whose
 * relay is the other inbound HTTP door. Returns the first message, or `true`.
 */
export const validateWebhookTriggersAgainstApp = (app: WebhookAppLike): true | string => {
  const sessionVerdict = validateSessionWebhookAuth(app)
  if (sessionVerdict !== true) return sessionVerdict
  const revealVerdict = validateRevealWriteOnly(app)
  if (revealVerdict !== true) return revealVerdict
  const runAsVerdict = validateWebhookRunAs(app)
  if (runAsVerdict !== true) return runAsVerdict
  const telemetryVerdict = validateTelemetryProjectReferences(app)
  if (telemetryVerdict !== true) return telemetryVerdict
  const suppressVerdict = validateEmailSuppressTriggers(app)
  if (suppressVerdict !== true) return suppressVerdict
  const signInClientVerdict = validateSignInClientTriggers(app)
  if (signInClientVerdict !== true) return signInClientVerdict
  const functionVerdict = validateFunctionEndpoints(app)
  return functionVerdict === true ? validateEmailTriggers(app) : functionVerdict
}
