/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One text to a phone through the operator's SMS gateway, for the phone
 * sign-in and the texted second factor.
 *
 * The same client and the same request as the `notification/sms` step: the
 * gateway the environment names (`SMS_GATEWAY_*`, its `json` or `twilio`
 * format, `smsGatewayRequest`), the guarded egress (`guardedFetch`: the address
 * judged, the hop sent to the address checked), the same deadline and byte cap,
 * no redirect followed, and the body treated as a secret. Never a provider of
 * its own. A destination outside `SMS_ALLOWED_COUNTRY_CODES` is never sent.
 *
 * Fail-closed: anything but a 2xx answer is `false`. Neither the number, the
 * text nor a credential is logged: a failure says only what went wrong in
 * general (no answer, a refused address, the status).
 */

import { smsGatewayRequest } from '@/domain/models/app/automations/actions/notification/sms-message-service'
import {
  isAllowedSmsDestination,
  parseSmsAllowedCountryCodes,
  parseSmsGateway,
  SMS_GATEWAY_ANSWER_MAX_BYTES,
  SMS_GATEWAY_TIMEOUT_MS,
  type SmsAllowedCountryCodes,
  type SmsGateway,
} from '@/domain/models/process-env/sms-gateway'
import { guardedFetch } from '@/infrastructure/egress/guarded-fetch'
import { logWarning } from '@/infrastructure/logging/logger'

/** Sends one text; `true` once the gateway took it. */
export type PhoneTextSender = (to: string, body: string) => Promise<boolean>

/** The gateway and the destinations the environment names, read once; `undefined` when unset. */
const settingsOf = (
  env: Readonly<Record<string, string | undefined>>
): { readonly gateway: SmsGateway; readonly allowed: SmsAllowedCountryCodes } | undefined => {
  try {
    const gateway = parseSmsGateway(env)
    const allowed = parseSmsAllowedCountryCodes(env)
    return gateway === undefined || allowed === undefined ? undefined : { gateway, allowed }
  } catch {
    // The boot refused a malformed gateway already; a server built without
    // that check (a test) texts nothing rather than guessing.
    return undefined
  }
}

/** The calling codes the environment allows, `undefined` when it lists none. */
export const allowedCallingCodesOf = (
  env: Readonly<Record<string, string | undefined>>
): SmsAllowedCountryCodes | undefined => settingsOf(env)?.allowed

/** The sender over the gateway `env` names. */
export const phoneTextSenderOf = (
  env: Readonly<Record<string, string | undefined>>
): PhoneTextSender => {
  const settings = settingsOf(env)
  return async (to, body) => {
    if (settings === undefined || !isAllowedSmsDestination(settings.allowed, to)) return false
    const request = smsGatewayRequest(settings.gateway, to, body)
    try {
      const sent = await guardedFetch(
        request.url,
        { method: 'POST', headers: request.headers, body: request.body },
        {
          timeoutMs: SMS_GATEWAY_TIMEOUT_MS,
          maxBodyBytes: SMS_GATEWAY_ANSWER_MAX_BYTES,
          bodyCarriesSecret: true,
          followRedirects: false,
        }
      )
      if (!sent.ok) {
        logWarning('The SMS gateway address was refused by the outbound guard; no code was sent', {
          reason: sent.reason,
        })
        return false
      }
      if (!sent.response.ok) {
        logWarning('The SMS gateway did not take a code', { status: String(sent.response.status) })
        return false
      }
      return true
    } catch {
      logWarning('The SMS gateway did not answer; a code may not have been sent')
      return false
    }
  }
}
