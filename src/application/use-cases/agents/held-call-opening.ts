/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Hold a call for a human: its row first, then this server's memory, with the
 * turn it paused.
 *
 * The row is what knows whether the person who asked still has an account, so a
 * call asked for somebody who is gone is held nowhere: nobody is left to answer
 * to, and nothing of it may run. While the rows cannot be written that is not
 * known, so a person's call is not held then either. A call nobody asked for (a
 * schedule, received mail, a visitor's chat) is kept by this server alone.
 */

import { Effect, Option } from 'effect'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { logError } from '@/infrastructure/logging/logger'
import { mirrorApprovalCreate, mirrorRecordOf } from './approval'
import type { ApprovalContinuation } from '@/application/ports/services/agent-approval-store'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'

/**
 * What became of a call asked to be held: it waits, its asker has no account any
 * more, or the request could not be saved. Only a `held` one is left to decide.
 */
export type HoldOutcome = 'held' | 'asker-gone' | 'unsaved'

export const openHeldCall = Effect.fn('agents.open-held-call')(function* (
  record: ApprovalRecord,
  continuation?: ApprovalContinuation
) {
  const kept = yield* mirrorApprovalCreate(mirrorRecordOf(record)).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError(`[agents] the held call ${record.id} could not be written on its row`, cause)
      })
    ),
    // effect-swallow: logged above; the answer below says what becomes of the call without its row.
    Effect.option
  )
  if (Option.isSome(kept) && kept.value === 'asker-gone') return 'asker-gone' satisfies HoldOutcome
  if (Option.isNone(kept) && record.requestedById !== undefined) {
    return 'unsaved' satisfies HoldOutcome
  }
  const store = yield* AgentApprovalStore
  yield* store.open(record, continuation)
  return 'held' satisfies HoldOutcome
})
