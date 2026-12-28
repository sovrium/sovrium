/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The held calls nobody decides, closed on the engine's own clock
 * (`held-call-closing.ts` says what a closed one keeps):
 *
 * - {@link closeUnaskedCalls}: the requests nobody is known to have asked for;
 * - {@link closeExpiredCalls}: the requests past their deadline;
 * - {@link clearClosedCalls}: the rows already closed that still hold a value,
 *   read once at start-up (closed by an earlier version, or by a server that
 *   stopped between the two writes).
 */

import { Effect, Option } from 'effect'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { logError } from '@/infrastructure/logging/logger'
import { closedCallOf, dropPausedTurn } from './held-call-closing'
import { readKeptApproval } from './kept-approvals'
import type { App } from '@/domain/models/app'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'

/** How many rows one step of a sweep reads. */
const PAGE = 200

/** The action a kept call names; none reads as no action at all. */
const actionOf = (payload: ApprovalRecord['actionPayload']): string => {
  const { action } = payload
  return typeof action === 'string' ? action : ''
}

const closedPayload = (app: App | undefined, payload: ApprovalRecord['actionPayload']) =>
  closedCallOf(app, { action: actionOf(payload), actionPayload: payload }).actionPayload

/**
 * The requests this server holds in memory: those past their deadline that no
 * row says so of are closed here, and one still waiting whose row was closed or
 * emptied meanwhile (an erasure) is let go of, its call with it. One of `unwritten`,
 * whose row could not be closed, is left whole for the next pass.
 */
const closeHere = (app: App, unwritten: ReadonlySet<string>) =>
  Effect.gen(function* () {
    const store = yield* AgentApprovalStore
    const held = (yield* Effect.forEach(app.agents ?? [], ({ name }) => store.list(name))).flat()
    yield* Effect.forEach(
      held.filter((record) => record.status === 'expired' && !unwritten.has(record.id)),
      (record) =>
        Effect.andThen(
          store.settle(record.id, closedCallOf(app, record)),
          dropPausedTurn(record.id)
        ),
      { discard: true }
    )
    yield* Effect.forEach(
      held.filter((record) => record.status === 'pending'),
      (record) => readKeptApproval(record.id, app),
      { discard: true }
    )
  })

/**
 * Close every request nobody answered before its deadline: `expired` on its
 * row, its call kept without its secrets, the turn it paused let go. Answers how
 * many rows it closed. A request answered meanwhile is left to its answer. The row
 * is written first: one that cannot be is logged, left as it is with its paused
 * turn, and closed by the next pass, without holding back the others of this one.
 */
export const closeExpiredCalls = Effect.fn('agents.close-expired-calls')(function* (app: App) {
  const repo = yield* ApprovalRepository
  const store = yield* AgentApprovalStore
  const due = yield* repo.listExpiredAgentCalls(new Date(), PAGE)
  const closed = yield* Effect.forEach(due, (row) =>
    Effect.gen(function* () {
      const actionPayload = closedPayload(app, row.actionPayload)
      const written = yield* repo.expireAgentCall(row.id, actionPayload).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            logError(`[held-calls] the expiry of ${row.id} could not be written`, cause)
          })
        ),
        // effect-swallow: logged above; the row still waits, so the next pass closes it.
        Effect.option
      )
      if (Option.isNone(written)) return 'unwritten' as const
      if (!written.value) return 'left' as const
      const held = Option.getOrUndefined(yield* store.get(row.id))
      // A decision taken here a moment before the deadline, its row not written yet.
      if (held?.status === 'approved' || held?.status === 'rejected') return 'left' as const
      yield* store.settle(row.id, { status: 'expired', actionPayload })
      yield* dropPausedTurn(row.id)
      return 'closed' as const
    })
  )
  const unwritten = due.filter((_, at) => closed[at] === 'unwritten').map((row) => row.id)
  yield* closeHere(app, new Set(unwritten))
  return closed.filter((end) => end === 'closed').length
})

/** One page of the requests nobody asked for, and those after it. */
const closeUnaskedFrom = (
  after: string | undefined
): Effect.Effect<number, unknown, ApprovalRepository | AgentApprovalStore> =>
  Effect.gen(function* () {
    const repo = yield* ApprovalRepository
    const store = yield* AgentApprovalStore
    const { ids, next } = yield* repo.listUnaskedAgentCalls(after, PAGE)
    const closed = yield* Effect.forEach(ids, (id) =>
      Effect.tap(repo.closeUnaskedAgentCall(id), () => store.forget(id))
    )
    const here = closed.filter(Boolean).length
    return next === undefined ? here : here + (yield* closeUnaskedFrom(next))
  })

/**
 * Close every waiting request nobody is known to have asked for, as every reader
 * already takes it (`unasked-call-service.ts`): `rejected` on its row, its call
 * and the turn it paused gone. Answers how many rows it closed.
 */
export const closeUnaskedCalls = Effect.fn('agents.close-unasked-calls')(() =>
  closeUnaskedFrom(undefined)
)

/** One page of closed rows, and those after it. */
const clearClosedFrom = (
  app: App,
  after: string | undefined
): Effect.Effect<number, unknown, ApprovalRepository> =>
  Effect.gen(function* () {
    const repo = yield* ApprovalRepository
    const rows = yield* repo.listClosedAgentCalls(after, PAGE)
    const held = rows
      .map(({ id, actionPayload }) => ({
        id,
        kept: JSON.stringify(actionPayload),
        closed: closedPayload(app, actionPayload),
      }))
      .filter(({ kept, closed }) => kept !== JSON.stringify(closed))
    yield* Effect.forEach(held, ({ id, closed }) => repo.replaceClosedAgentCall(id, closed), {
      discard: true,
    })
    const last = rows.at(-1)
    if (last === undefined || rows.length < PAGE) return held.length
    return held.length + (yield* clearClosedFrom(app, last.id))
  })

/**
 * Replace the secret arguments of every request already closed whose row still
 * holds them. Answers how many rows it changed: none, on every later start.
 */
export const clearClosedCalls = Effect.fn('agents.clear-closed-calls')((app: App) =>
  clearClosedFrom(app, undefined)
)
