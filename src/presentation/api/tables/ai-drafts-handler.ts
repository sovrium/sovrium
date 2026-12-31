/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/ai/drafts` — records of one table drafted by one of the app's
 * agents, for a page's `openAiDrafts` button. It WRITES NOTHING: the answer
 * holds the drafts, and the person creates the ones she keeps through the
 * table's ordinary create, with her own permissions (field write rules, row
 * rules, locks, link checks, validations and automations apply there).
 *
 * The body is `{ table, agent, prompt, count }`: it only PICKS one of the
 * drafts buttons the pages offer (`ai-page-action-gates.ts`). The fields
 * drafted are the declared button's, the system prompt is the agent's, and
 * the model is offered no tool. Her prompt is sent as her words.
 *
 * Order: 401 without a session; 503 without an AI provider; 400 for a body the
 * contract refuses; 404 for what no page she may open offers and for a table
 * she may not create records in; 400 for a count over the button's
 * `maxCount`; 429 for her chat rate limit, her allowance and the agent's
 * daily budget; then the model. An answer holding no usable draft is 502, as
 * is a provider failure, logged by its kind and the table.
 */

import { Effect } from 'effect'
import { writeRecordDrafts } from '@/application/use-cases/agents/record-drafts'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { aiDraftsRequestSchema, aiDraftsResponseSchema } from '@/domain/models/api/ai/drafts'
import { ApiErrorCode } from '@/domain/models/api/error'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { hasCreatePermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import { isAiProviderConfigured } from '@/domain/models/process-env/ai/ai-providers'
import { logError } from '@/infrastructure/logging/logger'
import { agentCallRefusalResponse } from '@/presentation/api/runtime/agent-call-refusal'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import {
  admitAiAction,
  aiCostRefusal,
  aiMemberCharge,
  borrowedAgent,
  type AdmittedAiAction,
} from './ai-page-action-gates'
import type { AiDraftsRequest } from '@/domain/models/api/ai/drafts'
import type { App } from '@/domain/models/app'
import type { DraftField } from '@/domain/models/app/tables/ai-draft-values-service'
import type { PageSessionReader } from '@/presentation/api/middleware/page-press-reader'
import type { Context } from 'hono'

/** The most drafts a button allows when it says nothing. */
const DEFAULT_MAX_COUNT = 5

/** A 502 answer, logged by its kind and the table, never with the prompt or the drafts. */
const badGateway = (c: Context, tableName: string, kind: string): Response => {
  logError('[ai-drafts] no drafts could be written', new Error(kind), { table: tableName })
  return c.json(
    errorBody({
      error: 'The AI did not write any usable draft. Try again in a moment.',
      code: ApiErrorCode.BAD_GATEWAY,
    }),
    502
  )
}

/** The fields the reachable buttons draft, as the table declares them. */
const draftFieldsOf = (admitted: AdmittedAiAction): readonly DraftField[] => {
  const named = new Set(admitted.actions.flatMap((action) => action.fields ?? []))
  return (admitted.table.fields ?? []).flatMap((field): readonly DraftField[] => {
    if (!named.has(field.name)) return []
    const options = 'options' in field ? (field.options as DraftField['options']) : undefined
    return [{ name: field.name, type: field.type, ...(options === undefined ? {} : { options }) }]
  })
}

/** The 400 of a count over what the button allows. */
const tooManyDrafts = (c: Context, maxCount: number): Response =>
  c.json(
    errorBody({
      error: `This button drafts at most ${String(maxCount)} records at a time.`,
      code: ApiErrorCode.BAD_REQUEST,
    }),
    400
  )

/** Check her create right and the count, then ask the agent. */
const draft = (c: Context, app: App, admitted: AdmittedAiAction, body: AiDraftsRequest) =>
  Effect.gen(function* () {
    const { table, agent, actions, reader } = admitted
    const roles = buildEffectiveRoles(reader.userRole, reader.userGroups)
    if (!hasCreatePermissionForRoles(table, roles, app)) return notFound(c)
    const maxCount = Math.max(...actions.map((action) => action.maxCount ?? DEFAULT_MAX_COUNT))
    if (body.count > maxCount) return tooManyDrafts(c, maxCount)
    const refused = yield* aiCostRefusal(c, app, admitted)
    if (refused !== undefined) return refused
    const drafts = yield* writeRecordDrafts({
      agent: borrowedAgent(agent),
      tableName: table.name,
      fields: draftFieldsOf(admitted),
      prompt: body.prompt,
      count: body.count,
      chargeMember: yield* aiMemberCharge(admitted),
    })
    if (drafts.length === 0) return badGateway(c, table.name, 'no usable draft')
    const answer = { drafts: drafts.map((fields) => ({ fields })), agent: agent.name }
    return shapedJson(c, answer, aiDraftsResponseSchema)
  }).pipe(
    Effect.catchTags({
      AgentCallRefused: (refused) => Effect.succeed(agentCallRefusalResponse(c, refused)),
      AiProviderError: () => Effect.succeed(badGateway(c, admitted.table.name, 'AiProviderError')),
      AiConfigError: () => Effect.succeed(badGateway(c, admitted.table.name, 'AiConfigError')),
      AiTimeoutError: () => Effect.succeed(badGateway(c, admitted.table.name, 'AiTimeoutError')),
    })
  )

export async function handleAiDrafts(
  c: Context,
  app: App | undefined,
  getSession: PageSessionReader | undefined
): Promise<Response> {
  const session = getSessionContext(c)
  if (session === undefined || isGuestSession(session.userId)) {
    return c.json(
      errorBody({ error: 'Authentication required', code: ApiErrorCode.UNAUTHORIZED }),
      401
    )
  }
  if (app === undefined) return notFound(c)
  if (!isAiProviderConfigured(requestEnv(c))) {
    return c.json(
      errorBody({
        error: 'AI provider not configured — the assistant is currently unavailable.',
        code: ApiErrorCode.SERVICE_UNAVAILABLE,
      }),
      503
    )
  }
  const body = await validateRequest(c, aiDraftsRequestSchema)
  if (!body.success) return body.response
  const program = Effect.gen(function* () {
    const admitted = yield* admitAiAction(c, app, {
      kind: 'openAiDrafts',
      request: { table: body.data.table, agent: body.data.agent },
      getSession,
    })
    if (admitted instanceof Response) return admitted
    return yield* draft(c, app, admitted, body.data)
  })
  return runHandlerEffect(c, answerFailures(c, program))
}
