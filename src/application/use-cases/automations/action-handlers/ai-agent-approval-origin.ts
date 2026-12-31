/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { logError } from '@/infrastructure/logging/logger'
import type { ActionRunContext, AutomationContext } from './shared'
import type { ApprovalOrigin } from '@/domain/models/app/agents/approval-record-service'

/** The message id a run's trigger data names, when it names one. */
const messageIdIn = (triggerData: unknown): string | undefined => {
  const messageId = (triggerData as { readonly messageId?: unknown } | null | undefined)?.messageId
  return typeof messageId === 'string' ? messageId : undefined
}

/**
 * The message a mail-started run's chain received: on the run the message
 * started, its own trigger data; on a run that run started, the root's,
 * read through the mark's `rootRunId`. A root that can no longer be read
 * names no message.
 */
const chainMessageId = (
  automation: AutomationContext,
  runContext: ActionRunContext | undefined
): Effect.Effect<string | undefined, never, AutomationRunRepository> => {
  const { mailOrigin } = automation
  const own =
    mailOrigin !== undefined && automation.trigger?.type === 'email'
      ? messageIdIn(runContext?.triggerData)
      : undefined
  const rootRunId = mailOrigin?.rootRunId
  if (own !== undefined || rootRunId === undefined || rootRunId === automation.runId) {
    return Effect.succeed(own)
  }
  return Effect.flatMap(Effect.service(AutomationRunRepository), (runs) =>
    runs.findById(rootRunId)
  ).pipe(
    Effect.map((root) => messageIdIn(root?.triggerData)),
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[inbound-email] the message of a held call could not be read', cause)
      })
    ),
    // effect-swallow: the held call still waits for a person; only the message id it names is missing.
    Effect.orElseSucceed(() => undefined)
  )
}

/**
 * Where a call this run's agent holds comes from: the run and its automation,
 * and for a run received mail started, or any run of its chain, the message
 * the chain received.
 */
export const approvalOriginOf = (
  automation: AutomationContext,
  runContext: ActionRunContext | undefined
): Effect.Effect<ApprovalOrigin, never, AutomationRunRepository> =>
  Effect.map(chainMessageId(automation, runContext), (messageId) => ({
    kind: automation.mailOrigin === undefined ? ('automation' as const) : ('mail' as const),
    ...(automation.runId === undefined ? {} : { runId: automation.runId }),
    automation: automation.name,
    ...(messageId === undefined ? {} : { messageId }),
  })).pipe(Effect.withSpan('automations.approval-origin'))
