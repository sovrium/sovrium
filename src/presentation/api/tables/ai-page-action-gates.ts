/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The gates a page's AI buttons share (`openAiSummary`, `openAiDrafts`), in
 * the order their routes run them:
 *
 *  1. the request names a table, a view (none for none) and an agent that an
 *     action of that kind declares on a page the caller may open, judged on
 *     the router's own session reader, the one a visit to the page is judged
 *     on; the agent is declared and its `tools.tables` lists the table. Any
 *     miss answers the 404 a table that does not exist answers;
 *  2. once admitted, what the call costs: her chat rate limit and her
 *     allowance with the agent (`limits.perMember`, `429` with
 *     `MEMBER_AI_LIMIT`, the agent and when it starts again), each before the
 *     model is asked. The agent's daily budget is reserved by the call itself
 *     (`meterModelStep`), refused as every agent road refuses it.
 *
 * The caller is always the session's account: no user id, role, field list
 * or prompt the client sends is ever read.
 */

import { Data, Effect } from 'effect'
import { AiMemberUsageRepository } from '@/application/ports/repositories/ai/ai-member-usage-repository'
import { admitMemberTurn, chargeMemberTurn } from '@/application/use-cases/agents/member-allowance'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole, getUserRoleColumn } from '@/application/use-cases/tables/user-role'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  reachableAiActions,
  type AiActionKind,
  type PageAiAction,
} from '@/domain/models/app/pages/page-ai-action-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { checkUserChatRateLimit } from '@/infrastructure/ai/agents/chat-rate-limit'
import { logError } from '@/infrastructure/logging/logger'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/** The router's own session reader, the one a page's `access` is judged on at render. */
export type AiPageSessionReader = (headers: Headers) => Promise<SessionInfo | undefined>

/** The router's session reader did not answer. */
class AiPageSessionReadError extends Data.TaggedError('AiPageSessionReadError')<{
  readonly cause: unknown
}> {}

/** What a request to a page AI route names. */
export interface AiActionRequest {
  readonly table: string
  readonly view?: string | undefined
  readonly agent: string
}

/** A request the pages admit: its table, view and agent, the actions admitting it, its reader. */
export interface AdmittedAiAction {
  readonly table: Table
  readonly view: NonNullable<Table['views']>[number] | undefined
  readonly agent: Agent
  readonly actions: readonly PageAiAction[]
  readonly reader: {
    readonly session: UserSession
    readonly userRole: string
    readonly userGroups: readonly string[]
  }
}

/** The caller a page's `access` is judged on; a reader that cannot answer admits no page. */
const pageSessionOf = (c: Context, getSession: AiPageSessionReader | undefined) =>
  (getSession === undefined
    ? Effect.undefined
    : Effect.tryPromise({
        try: () => getSession(c.req.raw.headers),
        catch: (cause) => new AiPageSessionReadError({ cause }),
      })
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[ai-page-action] the page session could not be read', cause))
    ),
    // effect-swallow: logged above; a session that cannot be read admits no
    // page, so the request answers 404 as for a page the caller may not open.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * The declared agent of `name` whose `tools.tables` lists `table`, unless it
 * is disabled: a disabled agent lends its model to no button.
 */
const agentFor = (app: App, name: string, table: Table): Agent | undefined => {
  const agent = app.agents?.find((candidate) => candidate.name === name)
  return agent?.enabled !== false && agent?.tools?.tables.includes(table.name) === true
    ? agent
    : undefined
}

/** The table, the view and the agent a request names, each declared; `undefined` when one is not. */
const namedTarget = (app: App, request: AiActionRequest) => {
  const table = findTableByIdOrName(app.tables, request.table)
  if (table === undefined) return undefined
  const view = request.view === undefined ? undefined : findViewByKey(table.views, request.view)
  if (request.view !== undefined && view === undefined) return undefined
  const agent = agentFor(app, request.agent, table)
  return agent === undefined ? undefined : { table, view, agent }
}

/** One page AI request: its kind, what it names, and the router's session reader. */
export interface AiActionAsk {
  readonly kind: AiActionKind
  readonly request: AiActionRequest
  readonly getSession: AiPageSessionReader | undefined
}

/**
 * Gate 1 (see the module header): the request as the pages admit it, or the
 * 404 a table that does not exist answers.
 */
export const admitAiAction = (c: Context, app: App, ask: AiActionAsk) =>
  Effect.gen(function* () {
    const session = getSessionContext(c)
    const target = namedTarget(app, ask.request)
    if (session === undefined || target === undefined) return notFound(c)
    const pageSession = yield* pageSessionOf(c, ask.getSession)
    if (pageSession?.userId !== session.userId) return notFound(c)
    const { table, view, agent } = target
    const viewId = view === undefined ? undefined : String(view.id)
    const declared = { tableName: table.name, viewId, agent: agent.name }
    const actions = reachableAiActions(app, ask.kind, declared, pageSession)
    if (actions.length === 0) return notFound(c)
    const [userRole, userGroups] = yield* Effect.all([
      getUserRole(session.userId, app),
      getUserGroups(session.userId),
    ])
    const admitted: AdmittedAiAction = {
      ...target,
      actions,
      reader: { session, userRole, userGroups },
    }
    return admitted
  })

/**
 * Gate 2 (see the module header): the `429` refusing the call, or `undefined`
 * when the model may be asked, the agent's day permitting.
 */
export const aiCostRefusal = (c: Context, app: App, admitted: AdmittedAiAction) =>
  Effect.gen(function* () {
    const { agent, reader } = admitted
    const { userId } = reader.session
    const rate = checkUserChatRateLimit(userId)
    if (rate.limited) return rateLimitedResponse(c, rate.retryAfter)
    const perMember = agent.limits?.perMember
    if (perMember !== undefined) {
      const roleColumn = yield* getUserRoleColumn(userId, app)
      const admission = yield* admitMemberTurn({
        agentName: agent.name,
        perMember,
        userId,
        roleColumn,
      })
      if (!admission.admitted) {
        return c.json(
          {
            ...errorBody({ error: admission.message, code: ApiErrorCode.MEMBER_AI_LIMIT }),
            agent: agent.name,
            resetsAt: admission.resetsAt.toISOString(),
          },
          429
        )
      }
    }
    // The agent's day is reserved by the call itself, before the model is asked.
    return undefined
  })

/**
 * The charge to her allowance of what the call cost, on the usage store the
 * request's services hold; `undefined` when the agent counts nobody's tokens.
 */
export const aiMemberCharge = (admitted: AdmittedAiAction) =>
  Effect.gen(function* () {
    const perMember = admitted.agent.limits?.perMember
    if (perMember === undefined) return undefined
    const usage = yield* AiMemberUsageRepository
    const member = {
      agentName: admitted.agent.name,
      perMember,
      userId: admitted.reader.session.userId,
    }
    return (tokens: number): Effect.Effect<void> =>
      chargeMemberTurn({ ...member, tokens }).pipe(
        Effect.provideService(AiMemberUsageRepository, usage)
      )
  })

/** What a page AI call borrows from the agent: its prompt and its sampling settings, never its tools. */
export const borrowedAgent = (agent: Agent) => ({
  name: agent.name,
  systemPrompt: [
    agent.systemPrompt,
    ...(agent.instructions ?? []).map((rule, index) => `${String(index + 1)}. ${rule}`),
  ].join('\n'),
  temperature: agent.temperature,
  maxTokens: agent.maxTokens,
  limits: agent.limits,
  enabled: agent.enabled,
})
