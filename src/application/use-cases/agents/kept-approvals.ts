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
 * still declares. Each only within the organisation the caller works in.
 *
 * A call of an organisation is answered only while its row is there: the
 * organisation may have been erased by a command beside this server, whose
 * memory it does not reach. One no row keeps is forgotten here.
 *
 * What the server holds of no organisation answers unless the database says otherwise:
 * - a request its row says closed (an erasure closes those its person asked for
 *   and those of the runs it empties, and nobody is known to have asked for some:
 *   `unasked-call-service.ts`) is closed here too, its call and its paused turn
 *   forgotten;
 * - a request no row keeps, its run deleted or emptied by an erasure, is
 *   forgotten the same way and is then unknown: a run goes with all it asked.
 *   The log says so, naming the request and its run and none of its values;
 * - a request no row ever kept, its run still there or none having raised it,
 *   goes on being answered, and so does any while the rows cannot be read.
 *
 * The rows are read BEFORE what the server holds. A decision is taken here first
 * and on the row next, so a read that ends during one finds it here as well, and
 * leaves the paused turn to it.
 *
 * A decision is taken by the row too, when there is one, and before the call runs
 * ({@link rowTakesDecision}).
 */

import { Effect, Option } from 'effect'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  approvalRecordFromStored,
  approvalStateAt,
  isOvertakenByRow,
} from '@/domain/models/app/agents/approval-record-service'
import { readsFiledUnder } from '@/domain/models/app/auth/organization-reach-service'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { mirrorRecordOf } from './approval'
import { closedCallOf } from './held-call-closing'
import type { App } from '@/domain/models/app'
import type {
  ApprovalRecord,
  StoredApproval,
} from '@/domain/models/app/agents/approval-record-service'

/** What the rows answer, or none when they could not be read or written: logged, never raised. */
const fromRows = <A, R>(
  what: string,
  program: Effect.Effect<A, unknown, R>
): Effect.Effect<Option.Option<A>, never, R> =>
  program.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError(`[agents] ${what}`, cause)
      })
    ),
    // effect-swallow: logged above; the requests of no organisation this server holds still answer without their rows.
    Effect.option
  )

const UNREADABLE = 'approval rows could not be read'

/**
 * A request read back from its row and kept in place of what this server held,
 * for an agent the config still declares. A turn it paused is forgotten.
 */
const keptAgain = (app: App | undefined, stored: StoredApproval) =>
  Effect.gen(function* () {
    const agent = app?.agents?.find((candidate) => candidate.name === stored.agentName)
    if (agent === undefined) return undefined
    const read = approvalRecordFromStored(stored, agent)
    // A row closed before its secrets were cleared is kept here without them.
    const isWaiting = approvalStateAt(read, Date.now()).status === 'pending'
    const record = isWaiting ? read : { ...read, ...closedCallOf(app, read) }
    const store = yield* AgentApprovalStore
    yield* store.forget(record.id)
    yield* store.open(record)
    return Option.getOrUndefined(yield* store.get(record.id))
  })

/** Whether a request answers from this server's memory alone: never one of an organisation. */
const answersWithoutRow = ({ organizationId }: ApprovalRecord): boolean =>
  organizationId === undefined

/**
 * What an organisation's request held here, that the rows read before did not
 * keep, answers: itself when its row was written meanwhile (its row comes before
 * this server's memory), and nothing once its row is gone, when it is forgotten.
 */
const withRowMeanwhile = (record: ApprovalRecord) =>
  Effect.gen(function* () {
    const repo = yield* ApprovalRepository
    const read = yield* fromRows(UNREADABLE, repo.findAgentApprovalRow(record.id))
    if (Option.isNone(read)) return []
    if (read.value !== undefined) return [record]
    yield* (yield* AgentApprovalStore).forget(record.id)
    yield* Effect.sync(() => {
      logWarning(`[agents] the held call ${record.id} was forgotten: its row is gone`)
    })
    return []
  })

/**
 * Forget those of `rowless` (requests held here that no row keeps) whose run is
 * gone from the history too, or emptied there, and those of an organisation
 * ({@link withRowMeanwhile}); answer the others.
 */
const forgetGone = (rowless: readonly ApprovalRecord[]) =>
  Effect.gen(function* () {
    const ofNobody = yield* forgetThoseOfGoneRuns(rowless.filter(answersWithoutRow))
    const ofOrganizations = rowless.filter((record) => !answersWithoutRow(record))
    return [...ofNobody, ...(yield* Effect.forEach(ofOrganizations, withRowMeanwhile)).flat()]
  })

/** Forget those of `rowless` whose run is gone from the history, and answer the others. */
const forgetThoseOfGoneRuns = (rowless: readonly ApprovalRecord[]) =>
  Effect.gen(function* () {
    const runIds = rowless.flatMap(({ origin }) =>
      origin?.runId === undefined ? [] : [origin.runId]
    )
    if (runIds.length === 0) return rowless
    const repo = yield* ApprovalRepository
    const inHistory = yield* fromRows(UNREADABLE, repo.findRunsInHistory(runIds))
    if (Option.isNone(inHistory)) return rowless
    const isGone = ({ origin }: ApprovalRecord) =>
      origin?.runId !== undefined && !inHistory.value.has(origin.runId)
    const store = yield* AgentApprovalStore
    yield* Effect.forEach(
      rowless.filter(isGone),
      (record) =>
        Effect.andThen(
          store.forget(record.id),
          Effect.sync(() => {
            logWarning(
              `[agents] the held call ${record.id} was forgotten: the run history does not hold its run ${String(record.origin?.runId)} any more, or never recorded it`
            )
          })
        ),
      { discard: true }
    )
    return rowless.filter((record) => !isGone(record))
  })

/**
 * The approval as of now, read from its row when the server no longer holds it
 * (it restarted) or its row overtook it; `undefined` for an unknown id, for one
 * deleted with its run or its organisation, and for one of another organisation.
 */
export const readKeptApproval = Effect.fn('agents.read-kept-approval')(function* (
  id: string,
  app: App | undefined
) {
  const store = yield* AgentApprovalStore
  const repo = yield* ApprovalRepository
  const read = yield* fromRows(UNREADABLE, repo.findAgentApprovalRow(id))
  const held = Option.getOrUndefined(yield* store.get(id))
  if (held !== undefined && !readsFiledUnder(yield* OrganizationBoundary, held.organizationId)) {
    return undefined
  }
  if (Option.isNone(read)) return held !== undefined && answersWithoutRow(held) ? held : undefined
  const stored = read.value
  if (stored === undefined) return held === undefined ? undefined : (yield* forgetGone([held]))[0]
  return held === undefined || isOvertakenByRow(held, stored) ? yield* keptAgain(app, stored) : held
})

const oldestFirst = (records: readonly ApprovalRecord[]): readonly ApprovalRecord[] =>
  records.toSorted((a, b) => a.createdAtMs - b.createdAtMs)

/** Every approval of `agentName`, each as of now ({@link readKeptApproval}), oldest first. */
export const listKeptApprovals = Effect.fn('agents.list-kept-approvals')(function* (
  agentName: string,
  app: App | undefined
) {
  const store = yield* AgentApprovalStore
  const repo = yield* ApprovalRepository
  const read = yield* fromRows(UNREADABLE, repo.listAgentApprovalRows(agentName))
  const reach = yield* OrganizationBoundary
  const held = (yield* store.list(agentName)).filter((record) =>
    readsFiledUnder(reach, record.organizationId)
  )
  if (Option.isNone(read)) return oldestFirst(held.filter(answersWithoutRow))
  const rows = new Map(read.value.map((row) => [row.id, row]))
  const known = new Set(held.map((record) => record.id))
  const isOvertaken = (record: ApprovalRecord) => {
    const row = rows.get(record.id)
    return row !== undefined && isOvertakenByRow(record, row)
  }
  const overtaken = new Set(held.filter(isOvertaken).map((record) => record.id))
  const fromTheirRows = read.value.filter((row) => !known.has(row.id) || overtaken.has(row.id))
  const again = yield* Effect.forEach(fromTheirRows, (row) => keptAgain(app, row))
  const rowless = yield* forgetGone(held.filter((record) => !rows.has(record.id)))
  return oldestFirst([
    ...held.filter((record) => rows.has(record.id) && !overtaken.has(record.id)),
    ...rowless,
    ...again.flatMap((record) => (record === undefined ? [] : [record])),
  ])
})

/**
 * Write the decision `decided`, taken here on the request `waiting`, on its row,
 * and answer what becomes of it:
 *
 * - `stands`: the row took it, or no row ever kept the request, which is of no
 *   organisation;
 * - `closed`: the row no longer waited (answered by another server, closed or
 *   deleted by an erasure, an organisation's included). The request is forgotten
 *   here with its paused turn, so the next read answers what the row says;
 * - `unwritten`: the row could not be written. The decision decides nothing: the
 *   request waits here again, whole, with its paused turn, and can be decided anew.
 */
export const rowTakesDecision = Effect.fn('agents.row-takes-decision')(function* (
  waiting: ApprovalRecord,
  decided: ApprovalRecord
) {
  const repo = yield* ApprovalRepository
  const answer = yield* fromRows(
    'approval decision could not be written on its row',
    repo.decideAgentApprovalRow(mirrorRecordOf(decided))
  )
  const store = yield* AgentApprovalStore
  if (Option.isNone(answer)) {
    const { status, actionPayload } = waiting
    yield* store.settle(decided.id, { status, actionPayload })
    return 'unwritten' as const
  }
  const stands =
    answer.value === 'decided' || (answer.value === 'unkept' && answersWithoutRow(waiting))
  if (stands) return 'stands' as const
  yield* store.forget(decided.id)
  return 'closed' as const
})

/**
 * The lines the agents left in the activity feed since this server started, of
 * the organisation the caller works in, without those of one erased since. Only
 * a caller reading several is asked for: who works in one works in it still.
 */
export const listKeptFeedLines = Effect.fn('agents.kept-feed-lines')(function* () {
  const reach = yield* OrganizationBoundary
  const lines = (yield* (yield* AgentApprovalStore).activity).filter((line) =>
    readsFiledUnder(reach, line.organizationId)
  )
  const named = [...new Set(lines.flatMap(({ organizationId }) => organizationId ?? []))]
  if (named.length === 0 || reach.kind === 'one') return lines
  const repo = yield* ApprovalRepository
  const read = yield* fromRows(
    'the erased organisations could not be read',
    repo.findErasedOrganizations(named)
  )
  // Unread, every organisation named is taken as erased.
  const erased = new Set(Option.getOrElse(read, () => named))
  return lines.filter(
    ({ organizationId }) => organizationId === undefined || !erased.has(organizationId)
  )
})
