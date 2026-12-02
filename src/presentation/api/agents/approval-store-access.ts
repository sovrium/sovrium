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
 * the process module behind the port.
 */

import { Effect, Option } from 'effect'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { approvalRecordFromStored } from '@/domain/models/app/agents/approval-record-service'
import { logError } from '@/infrastructure/logging/logger'
import type {
  AgentActionFeedEntry,
  ApprovalDecisionFeedEntry,
} from '@/application/ports/services/agent-approval-store'
import type { App } from '@/domain/models/app'
import type {
  ApprovalRecord,
  StoredApproval,
} from '@/domain/models/app/agents/approval-record-service'

const onStore = <A>(
  use: (store: AgentApprovalStore['Service']) => Effect.Effect<A>
): Effect.Effect<A, never, AgentApprovalStore> =>
  Effect.flatMap(Effect.service(AgentApprovalStore), use)

/** Keep an approval that paused no turn. */
export const openApproval = (
  record: ApprovalRecord
): Effect.Effect<void, never, AgentApprovalStore> => onStore((store) => store.open(record))

/** What the rows hold, read best-effort: a database that cannot answer reads as holding nothing more. */
const fromRows = <A>(
  program: Effect.Effect<A, unknown, ApprovalRepository>,
  none: A
): Effect.Effect<A, never, ApprovalRepository> =>
  program.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[agents] approval rows could not be read', cause)
      })
    ),
    // effect-swallow: the requests this server holds still answer; the rows only add those it lost.
    Effect.orElseSucceed(() => none)
  )

/**
 * A request this server no longer holds (it restarted), read back from its
 * row and kept again, for an agent the config still declares.
 */
const keptAgain = (app: App | undefined, stored: StoredApproval) =>
  Effect.gen(function* () {
    const agent = app?.agents?.find((candidate) => candidate.name === stored.agentName)
    if (agent === undefined) return undefined
    const record = approvalRecordFromStored(stored, agent)
    yield* onStore((store) => store.open(record))
    return yield* onStore((store) => Effect.map(store.get(record.id), Option.getOrUndefined))
  })

/** The approval as of now, or `undefined` for an unknown id. */
export const readApproval = (
  id: string
): Effect.Effect<ApprovalRecord | undefined, never, AgentApprovalStore> =>
  onStore((store) => Effect.map(store.get(id), Option.getOrUndefined))

/** Every approval of `agentName`, each as of now. */
export const listApprovals = (
  agentName: string
): Effect.Effect<ReadonlyArray<ApprovalRecord>, never, AgentApprovalStore> =>
  onStore((store) => store.list(agentName))

/**
 * The approval as of now, a request the server no longer holds in memory (it
 * restarted) read from its row; `undefined` for an unknown id.
 */
export const readKeptApproval = (
  id: string,
  app: App | undefined
): Effect.Effect<ApprovalRecord | undefined, never, AgentApprovalStore | ApprovalRepository> =>
  Effect.gen(function* () {
    const held = yield* readApproval(id)
    if (held !== undefined) return held
    const repo = yield* ApprovalRepository
    const stored = yield* fromRows(repo.findAgentApprovalRow(id), undefined)
    return stored === undefined ? undefined : yield* keptAgain(app, stored)
  })

/** Every approval of `agentName`, each as of now: those held in memory, then those only its rows keep. */
export const listKeptApprovals = (
  agentName: string,
  app: App | undefined
): Effect.Effect<ReadonlyArray<ApprovalRecord>, never, AgentApprovalStore | ApprovalRepository> =>
  Effect.gen(function* () {
    const held = yield* listApprovals(agentName)
    const repo = yield* ApprovalRepository
    const rows = yield* fromRows(repo.listAgentApprovalRows(agentName), [])
    const known = new Set(held.map((record) => record.id))
    const lost = yield* Effect.forEach(
      rows.filter((row) => !known.has(row.id)),
      (row) => keptAgain(app, row)
    )
    return [...held, ...lost.flatMap((record) => (record === undefined ? [] : [record]))].toSorted(
      (a, b) => a.createdAtMs - b.createdAtMs
    )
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
