/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * AI Chat automation-trigger flow.
 *
 * Bridges the generic `/api/ai/chat` route to the {@link parseAutomationIntent}
 * domain parser and the {@link runManualAutomation} executor — the
 * orchestration layer for `specs/ai/chat/trigger-automations.spec.ts`.
 *
 * A chat turn is a *trigger turn* when the user message parses to a recognised
 * automation-trigger intent ("Run the weekly report"). `evaluateTriggerTurn`
 * returns a {@link TriggerTurnResult} describing how the route should respond:
 *
 *  - `kind: 'none'`            — not a trigger turn (plain / query / mutation).
 *  - `kind: 'forbidden'`       — the caller's role is not permitted to trigger
 *                                this automation, by `permissions.trigger` or
 *                                by the manual trigger's `requiredRole`; the
 *                                route answers 404.
 *  - `kind: 'not-triggerable'` — the named automation exists but is NOT
 *                                manual-triggered (cron/record/webhook); chat
 *                                cannot run it.
 *  - `kind: 'not-found'`       — a trigger verb was used but no automation
 *                                matched.
 *  - `kind: 'triggered'`       — the manual automation ran; carries the
 *                                `type: 'automation'` action + reply text.
 *
 * The last automation result per session is remembered in a module-level Map
 * so a follow-up "What was the result of the last …" question can surface it.
 */

import { Effect } from 'effect'
import {
  rememberChatTurn,
  type ChatTurnToPersist,
} from '@/application/use-cases/agents/chat-turn/durable-memory'
import {
  type RunAutomationError,
  type RunAutomationResult,
} from '@/application/use-cases/automations/run-automation'
import { runManualAutomation } from '@/application/use-cases/automations/run-manual-automation'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import {
  parseAutomationIntent,
  type AutomationCandidate,
} from '@/domain/models/app/agents/ai-chat-automation-parser'
import { triggerOfTypeOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import { logError } from '@/infrastructure/logging/logger'
import {
  recordActivityLogRow,
  recordChatActivity,
} from '@/presentation/api/agents/chat-activity-log'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { appendConversationTurn } from './chat-conversation-store'
import { resolveUserEmail } from './chat-mutation-flow'
import { respondWithActions } from './chat-tool-reply'
import { admitChatTrigger } from './chat-trigger-gate'
import type { ChatAction } from '@/domain/models/api/ai/chat'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** Table-facing result of evaluating a turn for an automation trigger. */
export type TriggerTurnResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'forbidden'; readonly message: string }
  | { readonly kind: 'not-triggerable'; readonly reply: string }
  | { readonly kind: 'not-found'; readonly reply: string }
  | {
      readonly kind: 'triggered'
      readonly action: ChatAction
      readonly reply: string
      /** Run status surfaced on the response action. */
      readonly status: 'completed' | 'failed' | 'running'
      /** Run identifier — correlates with `GET /api/automations/runs/:id`. */
      readonly runId: string
    }

/** Inputs for evaluating a chat turn against the automation-trigger pipeline. */
export interface TriggerTurnInput {
  readonly app: App | undefined
  readonly message: string
  /** The acting user's role — drives the per-automation trigger RBAC gate. */
  readonly userRole: string
  /** The acting user's id — threaded into the run for activity attribution. */
  readonly userId: string
  /** The conversational reply produced by the AI provider for this turn. */
  readonly aiReply: string
}

/**
 * Project `app.automations[]` onto the minimal {@link AutomationCandidate}
 * shape the trigger parser consumes.
 */
const toAutomationCandidates = (app: App | undefined): ReadonlyArray<AutomationCandidate> =>
  (app?.automations ?? []).map((automation) => ({
    name: automation.name,
    // `manual` when one of its triggers is: the chat starts that one.
    triggerType: triggerOfTypeOrFirst(automation, 'manual').type,
  }))

/**
 * Map the engine-internal run status onto the public chat action status.
 * `'success'` → `'completed'`; everything else collapses to `'failed'`
 * (`'running'` is reserved for a future async-dispatch path).
 */
const toActionStatus = (
  status: RunAutomationResult['status']
): 'completed' | 'failed' | 'running' => (status === 'success' ? 'completed' : 'failed')

/**
 * Compose the reply text for a triggered automation: prefer the AI provider's
 * conversational text (the spec seeds run-result narratives there) and append
 * the automation name + status when the AI text does not already mention them
 * so the response stays self-describing.
 */
const composeTriggerReply = (aiReply: string, automationName: string, status: string): string => {
  const trimmed = aiReply.trim()
  if (trimmed.length > 0 && trimmed.toLowerCase().includes(automationName.toLowerCase())) {
    return trimmed
  }
  const prefix = trimmed.length > 0 ? `${trimmed} ` : ''
  return `${prefix}Automation "${automationName}" ${status}.`
}

/** Map a {@link RunAutomationError} onto the route-facing {@link TriggerTurnResult}. */
const errorToResult = (error: RunAutomationError, automationName: string): TriggerTurnResult => {
  if (error._tag === 'AutomationManualRoleRequired') {
    return {
      kind: 'forbidden',
      message: `You do not have permission to trigger the "${automationName}" automation.`,
    }
  }
  if (error._tag === 'AutomationNotManualTriggered') {
    return {
      kind: 'not-triggerable',
      reply: `The "${automationName}" automation cannot be triggered from chat — it runs on a schedule.`,
    }
  }
  if (error._tag === 'AutomationNotFound') {
    return {
      kind: 'not-found',
      reply: `The "${automationName}" automation was not found.`,
    }
  }
  // RegistrySeedError / defensive fallthrough — surface as a generic failure
  // reply rather than a 500 so the chat turn still completes.
  return {
    kind: 'triggered',
    action: {
      type: 'automation',
      description: `Automation "${automationName}" failed.`,
    },
    reply: `The "${automationName}" automation could not be completed.`,
    status: 'failed',
    runId: '',
  }
}

/**
 * Evaluate a chat turn for an automation trigger.
 *
 * Resolution order:
 *  1. Parse the message for a trigger intent — no verb → `kind: 'none'`.
 *  2. A trigger verb but no automation matched → `kind: 'not-found'`.
 *  3. A matched automation: judge it with {@link admitChatTrigger} — the
 *     `permissions.trigger` gate, then the manual trigger's role rule — and
 *     run it via `runManualAutomation` as the caller. A non-manual trigger
 *     surfaces as `kind: 'not-triggerable'`.
 */

/**
 * Project a turn's inputs onto the persistence shape.
 *
 * One expression at the call site, which is what keeps the two "complete the
 * turn" functions inside the project-wide function-length limit — they each
 * finish with a run of best-effort side effects and nothing else.
 */
const turnToPersist = (
  input: {
    readonly actorName: string
    readonly sessionId: string
    readonly message: string
    readonly parts?: { readonly stored: ChatTurnToPersist['userParts'] } | undefined
  },
  reply: string
): ChatTurnToPersist => ({
  userId: input.actorName,
  sessionId: input.sessionId,
  userMessage: input.message,
  assistantReply: reply,
  userParts: input.parts?.stored,
})

/**
 * Run a matched manual automation through the engine and shape the result
 * into a `kind: 'triggered'` (or error-derived) {@link TriggerTurnResult}.
 *
 * The caller's own role is passed to the engine, so the manual trigger's
 * `requiredRole` gate holds here exactly as on the direct trigger route —
 * {@link admitChatTrigger} has already judged it, and the engine re-checks it.
 */
interface RunMatchedInput {
  readonly app: App
  readonly name: string
  readonly message: string
  readonly userId: string
  readonly userRole: string
  readonly aiReply: string
}

const runMatchedAutomation = (input: RunMatchedInput) =>
  Effect.gen(function* () {
    const { app, name, message, userId, userRole, aiReply } = input
    // On the server's own services, never a freshly built automation runtime: a
    // second build would start a second set of render permits and an EMPTY
    // asset store, so a document step run from chat could not read `{ asset }`.
    const outcome = yield* Effect.result(
      runManualAutomation({
        name,
        app,
        userRole,
        triggerData: { body: { message } },
        userId,
        byName: true,
      })
    )
    if (outcome._tag === 'Failure') {
      logError(`[ai] automation "${name}" run failed (engine error)`, outcome.failure)
      return errorToResult(outcome.failure, name)
    }

    const status = toActionStatus(outcome.success.status)
    if (status === 'failed') {
      logError(
        `[ai] automation "${name}" run failed (runId=${outcome.success.runId})`,
        outcome.success.error ?? '(no error captured)'
      )
    }
    const reply = composeTriggerReply(aiReply, name, status)
    const action: ChatAction = {
      type: 'automation',
      name,
      status,
      runId: outcome.success.runId,
      description: `Automation "${name}" ${status}.`,
    }
    const triggered: TriggerTurnResult = {
      kind: 'triggered',
      action,
      reply,
      status,
      runId: outcome.success.runId,
    }
    return triggered
  })

/** A trigger turn settled before any run. */
const settled = (result: TriggerTurnResult) => Effect.succeed(result)

export const evaluateTriggerTurn = (input: TriggerTurnInput) =>
  Effect.flatMap(organizationRolesHeldBy(input.userId), (held) => answerTriggerTurn(input, held))

/** The turn's answer, for a caller holding `held` inside the organisation she works in. */
const answerTriggerTurn = (input: TriggerTurnInput, held: readonly string[]) => {
  const candidates = toAutomationCandidates(input.app)
  if (candidates.length === 0 || input.app === undefined) return settled({ kind: 'none' })

  const intent = parseAutomationIntent(input.message, candidates)
  if (intent === undefined) return settled({ kind: 'none' })
  if (intent.matched === 'unknown') {
    return settled({
      kind: 'not-found',
      reply: 'That automation was not found — it does not exist in this application.',
    })
  }

  const { name } = intent.automation
  const declared = input.app.automations?.find((a) => a.name === name)
  if (declared === undefined) {
    return settled({ kind: 'not-found', reply: `The "${name}" automation was not found.` })
  }

  // Both gates on the CALLER's role, before any run starts: a declared
  // `permissions.trigger` narrows who may ask, and the manual trigger's
  // `requiredRole` (admin when undeclared) still holds.
  const admission = admitChatTrigger(declared, input.app, input.userRole, held)
  if (admission === 'forbidden') {
    return settled({
      kind: 'forbidden',
      message: `You do not have permission to trigger the "${name}" automation.`,
    })
  }

  // A non-manual automation cannot be invoked from chat.
  if (admission === 'not-triggerable') {
    return settled({
      kind: 'not-triggerable',
      reply: `The "${name}" automation cannot be triggered from chat — it runs automatically on a ${intent.automation.triggerType} schedule.`,
    })
  }

  return runMatchedAutomation({
    app: input.app,
    name,
    message: input.message,
    userId: input.userId,
    userRole: input.userRole,
    aiReply: input.aiReply,
  })
}

/** Inputs for completing an automation-trigger chat turn into a Response. */
export interface CompleteTriggerInput {
  readonly app: App | undefined
  readonly message: string
  readonly sessionId: string
  readonly userRole: string
  /** Acting user's identifier — written to the activity log + history. */
  readonly actorName: string
  /** The conversational reply the AI provider produced for this turn. */
  readonly aiReply: string
  /** Remaining chat quota, surfaced as `X-RateLimit-Remaining` when set. */
  readonly rateLimitRemaining: number | undefined
}

/**
 * Evaluate a chat turn for an automation trigger and — when it IS a trigger
 * turn — build the complete HTTP `Response`. Returns `undefined` when the turn
 * is not a trigger turn so the route can fall through to the mutation path.
 *
 * Side effects (all best-effort): the completed exchange is persisted to
 * conversation history, and a `triggered` turn records an `ai.chat.automation`
 * activity row attributed to the acting user's email.
 * A `forbidden` turn records an `ai.chat.error` row and returns HTTP 403
 * `not-triggerable` / `not-found` turns return
 * a plain reply with an empty `actions[]` array.
 */
export const completeTriggerTurn = (c: Context, input: CompleteTriggerInput) =>
  Effect.gen(function* () {
    const trigger = yield* evaluateTriggerTurn({
      app: input.app,
      message: input.message,
      userRole: input.userRole,
      userId: input.actorName,
      aiReply: input.aiReply,
    })
    if (trigger.kind === 'none') return undefined

    if (trigger.kind === 'forbidden') {
      yield* recordChatActivity({ action: 'ai.chat.error', actorName: input.actorName })
      // S1 anti-enumeration: automation-trigger authz denials return 404 so the
      // user cannot discover which automations exist but are admin-only.
      // `trigger.message` is intentionally discarded from the response envelope.
      return notFound(c, 'Resource not found')
    }

    const { reply } = trigger
    appendConversationTurn(c, input, input.message, reply)
    yield* rememberChatTurn(turnToPersist(input, reply))

    if (trigger.kind === 'triggered') {
      const userEmail = yield* resolveUserEmail(input.actorName)
      yield* recordActivityLogRow({
        actorType: 'user',
        actorName: input.actorName,
        action: 'ai.chat.automation',
        userEmail,
      })
      return respondWithActions(c, {
        reply,
        actions: [trigger.action],
        sessionId: input.sessionId,
        rateLimitRemaining: input.rateLimitRemaining,
      })
    }

    // `not-triggerable` / `not-found` — record a plain message activity row and
    // return an empty `actions[]` array.
    yield* recordChatActivity({ action: 'ai.chat.message', actorName: input.actorName })
    return respondWithActions(c, {
      reply,
      actions: [],
      sessionId: input.sessionId,
      rateLimitRemaining: input.rateLimitRemaining,
    })
  })
