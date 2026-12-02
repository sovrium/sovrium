/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one answer an HTTP road gives a model call of an agent refused before
 * the model was asked (`AgentCallRefused`, decided by `meterModelStep` on every
 * road): the agent is disabled, `403`; its day could not hold the call, `429`
 * with `AGENT_DAILY_BUDGET` and `Retry-After` until the next midnight UTC; or
 * its day could not be read, `503`. Every road that runs an agent answers through here, so the chat, the
 * execute and schedule routes, the embed turn and the page AI buttons say the
 * same thing in the same shape.
 */

import { ApiErrorCode } from '@/domain/models/api/error'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import type { AgentCallRefused } from '@/application/ports/services/ai-service'
import type { Context } from 'hono'

/** The code and status of each refusal: a disabled agent is the operator's setting, not an access denial. */
const ANSWERS = {
  disabled: { code: ApiErrorCode.FORBIDDEN, status: 403 },
  'budget-exhausted': { code: ApiErrorCode.AGENT_DAILY_BUDGET, status: 429 },
  'budget-unreadable': { code: ApiErrorCode.SERVICE_UNAVAILABLE, status: 503 },
} as const

/** The code a refused agent call is answered with, in a body or a stream's last event. */
export const agentCallRefusalCode = (refused: AgentCallRefused): ApiErrorCode =>
  ANSWERS[refused.reason].code

/** Answer a refused agent call; a spent day says, in `Retry-After`, when it starts again. */
export const agentCallRefusalResponse = (c: Context, refused: AgentCallRefused): Response =>
  c.json(
    errorBody({ error: refused.message, code: agentCallRefusalCode(refused) }),
    ANSWERS[refused.reason].status,
    refused.retryAfterSeconds === undefined
      ? {}
      : { 'Retry-After': String(refused.retryAfterSeconds) }
  )
