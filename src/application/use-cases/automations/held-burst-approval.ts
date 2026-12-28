/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The approval a burst opens under `floodProtection.approvers`, decided.
 *
 * The request sits on the burst's first held run, not on a step: approving it
 * releases every run the automation held since that run, in creation order,
 * with the same claim as the shell; rejecting it discards them. A burst is one
 * organisation's: the runs the automation held of the others are left waiting. The answer
 * returns once the request is claimed; the runs go on in the background.
 * A request on any other run is not this module's: the caller resumes it.
 */

import { Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { logError } from '@/infrastructure/logging/logger'
import { discardHeldRuns, releaseHeldRuns } from './held-runs'
import { startInTrackedBackground } from './tracked-background'
import type { App } from '@/domain/models/app'

/** The run a request sits on, when it is a held run: its automation, its organisation, when it was held. */
const heldRunOf = (runId: string) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const run = yield* repo.findById(runId)
    if (run?.status !== 'held') return undefined
    const [row] = yield* repo.listHeldRuns({ automationId: run.automationId, runId, limit: 1 })
    return row === undefined
      ? undefined
      : {
          automationName: run.automationName,
          since: row.createdAt,
          burst: { organizationId: run.organizationId },
        }
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] the run of an approval could not be read', cause))
    ),
    // effect-swallow: logged above; the request is then resolved as any other.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * Decide the burst whose first held run `runId` is: `undefined` when it is not
 * one, else the claimed decision, the release or discard running behind it.
 */
export const resolveHeldBurst = Effect.fn('automations.resolve-held-burst')(function* (input: {
  readonly runId: string
  readonly approvalId: string
  readonly decision: 'approved' | 'rejected'
  readonly app: App
  readonly caller: { readonly userId?: string | undefined } | undefined
}) {
  const userId = input.caller?.userId
  const held = yield* heldRunOf(input.runId)
  if (held === undefined) return undefined
  const claimed = yield* (yield* AutomationApprovalRepository).resolvePending({
    id: input.approvalId,
    status: input.decision,
    ...(userId === undefined ? {} : { approvedById: userId }),
  })
  if (claimed === undefined) {
    return yield* Effect.fail({
      _tag: 'ApprovalAlreadyResolved' as const,
      approvalId: input.approvalId,
      status: input.decision,
    })
  }
  const target = { app: input.app, ...held }
  const actor = { id: userId ?? null, type: 'user' as const, role: 'operator' as const }
  yield* startInTrackedBackground(
    'approval',
    (input.decision === 'approved'
      ? releaseHeldRuns(target, actor)
      : discardHeldRuns(target, actor)
    ).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[automations] a held burst was not settled', cause))
      )
    )
  )
  return { decision: input.decision, runId: input.runId, approvalId: input.approvalId } as const
})
