/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiProviderError, AiTimeoutError } from '@/application/ports/services/ai-service'
import type { ActionOutcome } from './shared'
import type { AgentCallRefused, AiError } from '@/application/ports/services/ai-service'

// ---------------------------------------------------------------------------
// Structured AI-error envelope
//
// Every `ai:*` runtime failure (provider HTTP error, "AI not configured",
// malformed-JSON in `ai:extract`, an agent tool call outside its allowlist) is
// classified into a `{ code, message, retryable }` triple and FAILS its step:
// the run stops there unless the step sets `continueOnError`, a `retry` policy
// attempts it again when `retryable`, and a synchronous webhook caller gets
// the failed-run answer. The triple is not left in `output`: an `error` key
// there would shadow the step's own `error.message` for later steps.
// ---------------------------------------------------------------------------

/** The classification of every `ai:*` failure, folded into its failed step. */
export interface AiErrorEnvelope {
  /** Machine-readable error class (e.g. `rate_limit_exceeded`, `parse_error`). */
  readonly code: string
  /** Operator-facing diagnostic (already credential-safe; the run loop additionally redacts). */
  readonly message: string
  /** True when retrying the same request might succeed (transient provider state). */
  readonly retryable: boolean
}

/**
 * Classify an {@link AiError} from the `AiService` port into the structured
 * {@link AiErrorEnvelope} the automation runtime exposes. HTTP status codes
 * drive the mapping: 429 → rate-limit (retryable), 401/403 → authentication
 * (non-retryable), 408/504 → gateway timeout (retryable), other 5xx →
 * provider-unavailable (retryable). An `AiTimeoutError` (the call's own deadline
 * passed with no answer) is a gateway timeout too, retryable. `AiConfigError`
 * (no provider configured / missing credentials) is non-retryable. An agent call
 * refused because the agent is disabled, or its daily budget is spent, fails
 * with its sentence, not retried; a day that could not be read is retryable. Messages never include the
 * `Authorization` header or API key — the live adapter only ever folds the
 * provider's own response body into the message, and the run loop redacts
 * connection literals on top.
 */
// eslint-disable-next-line functional/prefer-immutable-types -- AiError tagged classes are mutable by Data.TaggedError design
export const classifyAiError = (err: AiError): AiErrorEnvelope =>
  err._tag === 'AgentCallRefused' ? refusedCallEnvelope(err) : classifyProviderError(err)

/** An agent call refused before the model was asked, by the agent's day. */
const refusedCallEnvelope = (err: Readonly<AgentCallRefused>): AiErrorEnvelope => {
  if (err.reason === 'disabled') {
    return { code: 'agent_disabled', message: err.message, retryable: false }
  }
  return err.reason === 'budget-exhausted'
    ? { code: 'agent_daily_budget_exhausted', message: err.message, retryable: false }
    : { code: 'agent_daily_budget_unavailable', message: err.message, retryable: true }
}

// eslint-disable-next-line functional/prefer-immutable-types -- AiError tagged classes are mutable by Data.TaggedError design
const classifyProviderError = (err: Exclude<AiError, AgentCallRefused>): AiErrorEnvelope => {
  if (err instanceof AiTimeoutError) {
    return { code: 'gateway_timeout', message: err.message, retryable: true }
  }
  if (!(err instanceof AiProviderError)) {
    return { code: 'ai_not_configured', message: err.message, retryable: false }
  }
  const { statusCode, message } = err
  if (statusCode === 429) {
    return { code: 'rate_limit_exceeded', message, retryable: true }
  }
  if (statusCode === 401 || statusCode === 403) {
    return {
      code: 'authentication_error',
      message: `AI provider authentication failed (HTTP ${String(statusCode)})`,
      retryable: false,
    }
  }
  if (statusCode === 408 || statusCode === 504) {
    return { code: 'gateway_timeout', message, retryable: true }
  }
  if (statusCode >= 500) {
    return { code: 'provider_unavailable', message, retryable: true }
  }
  return { code: 'provider_error', message, retryable: false }
}

/**
 * Build the FAILED `ActionOutcome` for an `ai:*` runtime failure. The error
 * reads `<code>: <message>`, so `{{steps.<name>.error.message}}` names the
 * code; `retryable` is what the retry loop reads first; no `output` is set, so
 * no generated or extracted field reaches a later step.
 */
export const aiErrorOutcome = (envelope: AiErrorEnvelope): ActionOutcome => ({
  status: 'failure',
  error: `${envelope.code}: ${envelope.message}`,
  retryable: envelope.retryable,
})
