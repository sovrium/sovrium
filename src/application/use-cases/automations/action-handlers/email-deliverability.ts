/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  EmailDeliverabilityRepository,
  type EmailSuppressionReason,
} from '@/application/ports/repositories/automations/email-deliverability-repository'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  isCalledRun,
  recordedChainRootOf,
} from '@/domain/models/app/automations/run-chain-root-service'
import {
  emailListChainIssue,
  type ListOperator,
} from '@/domain/models/app/automations/trigger/email-suppress-trigger-validation'
import { actionAttributes, stringProp } from './shared'
import type { ActionHandler, ActionRunContext } from './shared'

/** One address, nothing else: no list, no display name, no spaces. */
const SINGLE_ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/

const REASONS: ReadonlySet<string> = new Set(['bounce', 'complaint', 'unsubscribe'])

/** A database failure as the step's failure, never its cause (it may name the address). */
const ledgerFailure = (operation: string) => () =>
  Effect.succeed({
    status: 'failure' as const,
    error: `${operation} could not reach the suppression list`,
  })

/** The trigger entry the run loop recorded as having started this run, if any. */
const startedByOf = (
  runContext: ActionRunContext | undefined
): { readonly type: string; readonly name: string } | undefined => {
  const startedBy = runContext?.triggerData['startedBy']
  if (startedBy === null || typeof startedBy !== 'object') return undefined
  const { type, name } = startedBy as { readonly type?: unknown; readonly name?: unknown }
  return typeof type === 'string' && typeof name === 'string' ? { type, name } : undefined
}

/**
 * Why this run may not change the suppression list with `operator`, or
 * `undefined`: judged on its own starting entry and, when another automation
 * called it (by a step or from a code step), on the run that started the call
 * chain, since a called run's own entry is `automation-call`. A called run
 * whose chain cannot be traced is refused.
 */
const chainIssueOf = (
  app: Parameters<typeof emailListChainIssue>[0],
  automationName: string,
  runContext: ActionRunContext | undefined,
  operator: ListOperator
): string | undefined => {
  const triggerData = runContext?.triggerData ?? {}
  return emailListChainIssue(
    app,
    {
      automation: automationName,
      startedBy: startedByOf(runContext),
      called: isCalledRun(triggerData, runContext?.callDepth),
      root: recordedChainRootOf(triggerData),
    },
    operator
  )
}

/**
 * `email/suppress` — add an address to the suppression list, for one category
 * or (without `category`) every one. A `messageId` naming a message a bulk
 * send sent counts the bounce or complaint under its campaign. Only a signed
 * webhook may run it: `validate` refuses it behind an unsigned webhook or a
 * form, directly or through `automation/call`, and the step refuses itself the
 * same way when such a trigger started the run or its call chain, so a config
 * that skipped validation cannot open it to a stranger.
 */
export const handleEmailSuppress: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const refused = chainIssueOf(app, automation.name, runContext, 'suppress')
    if (refused !== undefined) {
      return { status: 'failure', error: `email.suppress ${refused}` } as const
    }
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const address = stringProp(props, 'address').trim()
    if (!SINGLE_ADDRESS.test(address)) {
      return { status: 'failure', error: 'email.suppress needs exactly one address' } as const
    }
    const reason = stringProp(props, 'reason')
    if (!REASONS.has(reason)) {
      return { status: 'failure', error: `email.suppress reason "${reason}" is unknown` } as const
    }
    const category = stringProp(props, 'category')
    const messageId = stringProp(props, 'messageId').trim()
    const repo = yield* EmailDeliverabilityRepository
    yield* repo.suppress({
      address,
      reason: reason as EmailSuppressionReason,
      ...(category === '' ? {} : { category }),
    })
    if (messageId !== '' && reason !== 'unsubscribe') {
      yield* repo.markReported({ messageId, reason: reason as 'bounce' | 'complaint' })
    }
    return {
      status: 'success',
      output: { suppressed: true, reason, category: category === '' ? null : category },
    } as const
  }).pipe(
    Effect.catchTag('EmailDeliverabilityDatabaseError', ledgerFailure('email.suppress')),
    Effect.withSpan('automations.handle-email-suppress', { attributes: actionAttributes(action) })
  )

/** What an `email/unsuppress` step asks: one address, its category (or `null`), and `force`. */
interface LiftRequest {
  readonly address: string
  readonly category: string | null
  readonly forced: boolean
}

/** The step's props as a lift, or the failure a malformed address is. */
const liftRequestOf = (action: Readonly<Record<string, unknown>>): LiftRequest | undefined => {
  const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
  const address = stringProp(props, 'address').trim()
  if (!SINGLE_ADDRESS.test(address)) return undefined
  const category = stringProp(props, 'category')
  return { address, category: category === '' ? null : category, forced: props['force'] === true }
}

/** The audit entry of a lift that took entries off: by category, never by address. */
const auditLift = (
  request: LiftRequest,
  automation: { readonly name: string; readonly runId?: string | undefined },
  lifted: { readonly lifted: number; readonly reasons: readonly EmailSuppressionReason[] }
) =>
  emitAuditEvent({
    action: AUDIT_ACTIONS.EMAIL_SUPPRESSION_LIFTED,
    actor: { id: null, type: 'automation', role: 'system' },
    resourceId: request.category ?? '*',
    severity: 'info',
    result: 'success',
    transport: 'automation',
    metadata: {
      automation: automation.name,
      runId: automation.runId ?? null,
      category: request.category,
      lifted: lifted.lifted,
      reasons: lifted.reasons,
      forced: request.forced,
    },
  })

/**
 * `email/unsuppress` — take an address off the suppression list, for one
 * category or (without `category`) every one. An entry recorded for a bounce
 * or a complaint is lifted only with `force: true`; without it nothing is
 * lifted and the step fails naming the reason. The same gate as
 * `email/suppress` refuses the step behind an unsigned webhook or a form
 * submission, judged on the run that started the call chain when another
 * automation called this one. Each lift that took an entry off is audited by
 * category, never by address.
 */
export const handleEmailUnsuppress: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const refused = chainIssueOf(app, automation.name, runContext, 'unsuppress')
    if (refused !== undefined) {
      return { status: 'failure', error: `email.unsuppress ${refused}` } as const
    }
    const request = liftRequestOf(action)
    if (request === undefined) {
      return { status: 'failure', error: 'email.unsuppress needs exactly one address' } as const
    }
    const outcome = yield* (yield* EmailDeliverabilityRepository).unsuppress({
      address: request.address,
      ...(request.category === null ? {} : { category: request.category }),
      force: request.forced,
    })
    if (outcome.kind === 'refused') {
      return {
        status: 'failure',
        error: `email.unsuppress kept a ${outcome.reason} entry: set force: true to lift it`,
      } as const
    }
    if (outcome.lifted > 0) yield* auditLift(request, automation, outcome)
    return {
      status: 'success',
      output: { lifted: outcome.lifted, category: request.category },
    } as const
  }).pipe(
    Effect.catchTag('EmailDeliverabilityDatabaseError', ledgerFailure('email.unsuppress')),
    Effect.withSpan('automations.handle-email-unsuppress', {
      attributes: actionAttributes(action),
    })
  )

/**
 * `email/stats` — the counts of the messages a campaign and/or a category
 * sent: `{ sent, opened, bounced, complained, unsubscribed }`. A skipped
 * recipient was never sent, so is not counted.
 */
export const handleEmailStats: ActionHandler = (action) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const campaign = stringProp(props, 'campaign')
    const category = stringProp(props, 'category')
    if (campaign === '' && category === '') {
      return {
        status: 'failure',
        error: 'email.stats needs `campaign`, `category` or both',
      } as const
    }
    const repo = yield* EmailDeliverabilityRepository
    const counts = yield* repo.countMessages({
      ...(campaign === '' ? {} : { campaign }),
      ...(category === '' ? {} : { category }),
    })
    return { status: 'success', output: { ...counts } } as const
  }).pipe(
    Effect.catchTag('EmailDeliverabilityDatabaseError', ledgerFailure('email.stats')),
    Effect.withSpan('automations.handle-email-stats', { attributes: actionAttributes(action) })
  )

/** The suppression list's and the ledger's handlers, as the registry dispatches them. */
export const EMAIL_LIST_HANDLERS: ReadonlyArray<readonly [string, ActionHandler]> = [
  ['email/suppress', handleEmailSuppress],
  ['email/unsuppress', handleEmailUnsuppress],
  ['email/stats', handleEmailStats],
]
