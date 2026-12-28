/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The agent approval store, as the agent routes reach it: through
 * the `AgentApprovalStore` port on the server's own runtime — the same store
 * the agent runtime opens approvals in and resumes turns from — never through
 * the process module behind the port. The approvals only their rows keep are
 * read back by the `kept-approvals` use-case.
 */

import { Effect, Option } from 'effect'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { readsFiledUnder } from '@/domain/models/app/auth/organization-reach-service'
import type {
  AgentActionFeedEntry,
  ApprovalDecisionFeedEntry,
} from '@/application/ports/services/agent-approval-store'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'

const onStore = <A>(
  use: (store: AgentApprovalStore['Service']) => Effect.Effect<A>
): Effect.Effect<A, never, AgentApprovalStore> =>
  Effect.flatMap(Effect.service(AgentApprovalStore), use)

/** The approval as of now, or `undefined` for an unknown id and for one of another organisation. */
export const readApproval = (
  id: string
): Effect.Effect<ApprovalRecord | undefined, never, AgentApprovalStore | OrganizationBoundary> =>
  Effect.gen(function* () {
    const record = Option.getOrUndefined(yield* onStore((store) => store.get(id)))
    const reach = yield* OrganizationBoundary
    return record !== undefined && readsFiledUnder(reach, record.organizationId)
      ? record
      : undefined
  })

/** Apply a decision's `patch` to a pending approval; `undefined` when it is unknown or no longer pending. */
export const decideApproval = (
  id: string,
  patch: Partial<ApprovalRecord>
): Effect.Effect<ApprovalRecord | undefined, never, AgentApprovalStore> =>
  onStore((store) => Effect.map(store.decide(id, patch), Option.getOrUndefined))

/** Write what an approved call did once it ran; `undefined` for an unknown id. */
export const settleApproval = (
  id: string,
  patch: Pick<ApprovalRecord, 'execution' | 'actionExecuted' | 'executedAs'>
): Effect.Effect<ApprovalRecord | undefined, never, AgentApprovalStore> =>
  onStore((store) => Effect.map(store.settle(id, patch), Option.getOrUndefined))

/** Put an approval decision on the activity feed. */
export const recordApprovalDecision = (
  entry: ApprovalDecisionFeedEntry
): Effect.Effect<void, never, AgentApprovalStore> => onStore((store) => store.recordDecision(entry))

/** Put an agent action on the activity feed. */
export const recordFeedAction = (
  entry: AgentActionFeedEntry
): Effect.Effect<void, never, AgentApprovalStore> => onStore((store) => store.recordAction(entry))
