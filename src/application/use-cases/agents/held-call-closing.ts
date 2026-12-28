/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the server keeps of a held call once nothing can run it any more.
 *
 * While a request waits it keeps its call whole: approved after a restart, the
 * call must still run. Once it is approved, rejected or expired, its secret
 * arguments (`secret-props.ts`) are replaced by `***`, in memory and on its
 * row, and the rest stays as the record of what was decided. The decision
 * itself does it (`approval-decision.ts`); `held-call-sweep.ts` does it for the
 * requests nobody decided.
 */

import { Effect } from 'effect'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { maskHeldArguments } from '../automations/run/secret-props'
import type { App } from '@/domain/models/app'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'

/** The call of a request as it is kept once closed: its secret arguments masked. */
export const closedCallOf = (
  app: App | undefined,
  record: Pick<ApprovalRecord, 'action' | 'actionPayload'>
): Pick<ApprovalRecord, 'actionPayload'> => ({
  actionPayload: maskHeldArguments(app, record.action, record.actionPayload),
})

/** Let go of the turn a request paused, which holds its call as the agent wrote it. */
export const dropPausedTurn = Effect.fn('agents.drop-paused-turn')(function* (id: string) {
  const store = yield* AgentApprovalStore
  yield* store.takeContinuation(id)
})
