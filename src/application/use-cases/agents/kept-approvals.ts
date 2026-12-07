/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The approvals the agent routes answer: those the server holds in memory, and
 * those only their rows keep — a request this server no longer holds because
 * it restarted, read back from its row and kept again, for an agent the config
 * still declares.
 */

import { Effect, Option } from 'effect'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { approvalRecordFromStored } from '@/domain/models/app/agents/approval-record-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'
import type {
  ApprovalRecord,
  StoredApproval,
} from '@/domain/models/app/agents/approval-record-service'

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
    const store = yield* AgentApprovalStore
    yield* store.open(record)
    return Option.getOrUndefined(yield* store.get(record.id))
  })

/**
 * The approval as of now, a request the server no longer holds in memory (it
 * restarted) read from its row; `undefined` for an unknown id.
 */
export const readKeptApproval = Effect.fn('agents.read-kept-approval')(function* (
  id: string,
  app: App | undefined
) {
  const store = yield* AgentApprovalStore
  const held = Option.getOrUndefined(yield* store.get(id))
  if (held !== undefined) return held
  const repo = yield* ApprovalRepository
  const stored = yield* fromRows(repo.findAgentApprovalRow(id), undefined)
  return stored === undefined ? undefined : yield* keptAgain(app, stored)
})

/** Every approval of `agentName`, each as of now: those held in memory, then those only its rows keep. */
export const listKeptApprovals = Effect.fn('agents.list-kept-approvals')(function* (
  agentName: string,
  app: App | undefined
) {
  const store = yield* AgentApprovalStore
  const held = yield* store.list(agentName)
  const repo = yield* ApprovalRepository
  const rows = yield* fromRows(repo.listAgentApprovalRows(agentName), [])
  const known = new Set(held.map((record) => record.id))
  const lost = yield* Effect.forEach(
    rows.filter((row) => !known.has(row.id)),
    (row) => keptAgain(app, row)
  )
  return [...held, ...lost.flatMap((record) => (record === undefined ? [] : [record]))].toSorted(
    (a: ApprovalRecord, b: ApprovalRecord) => a.createdAtMs - b.createdAtMs
  )
})
