/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Close the approval requests nobody answered before their timeout.
 *
 * An approval step with `timeout` stores its deadline on the request; this
 * sweep is what enforces it. Every pending automation-step request whose
 * deadline has passed is resolved by its step's `onTimeout` — `approve`
 * resumes the run, `reject` ends it (or resumes it under `onReject:
 * continue`) — through the same `applyApprovalOutcome` a person's answer
 * takes, with the step output reading `resolvedBy: timeout`. A request whose
 * step says `escalate`, or declares no `onTimeout`, stays open.
 *
 * Run every minute and once at start-up by `register-approval-expiry.ts`, and
 * on demand by the token-gated `POST /api/internal/automations/expire-approvals`.
 * The sweep is not what makes a timeout exact: a person answering after the
 * deadline but before the next tick applies the timeout first and is refused
 * (see `resolve-automation-approval.ts`).
 *
 * It then judges every pending request requiring a quorum again, and rejects
 * one that can no longer reach its count because an approver can no longer
 * answer (`approval-quorum-judgement.ts`), its output reading `resolvedBy:
 * quorum`.
 *
 * The sweep pages through the expired rows oldest deadline first, stepping past
 * the ones it leaves open, and resolves at most 200 per run. The claim inside
 * `applyApprovalOutcome` is a compare-and-set on `pending`, so a sweep that
 * races a person, the on-demand route or another server on the same database
 * resolves each request at most once, and the loser moves on without a log.
 */

import { Clock, Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { logError } from '@/infrastructure/logging/logger'
import { cannotAnswerOf } from './approval-quorum-judgement'
import { loadApprovalRunTarget } from './approval-run-target'
import {
  applyApprovalOutcome,
  timeoutOutcomeOf,
  type ResolveApprovalError,
  type ResolveRequirements,
} from './resolve-automation-approval'
import type {
  AutomationApprovalDatabaseError,
  AutomationApprovalRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import type { App } from '@/domain/models/app'

/** Expired requests read per page. */
const PAGE_SIZE = 200

/** At most this many requests are resolved per sweep; the next tick takes the rest. */
const MAX_RESOLVED_PER_SWEEP = 200

/**
 * At most this many pages are read per sweep. A page only ends early on the
 * requests the sweep leaves open, so this bounds the reading a large stock of
 * `escalate` requests costs each minute; the stock past it is starved until
 * it is answered, and the sweep's "left open" rows tell the operator so.
 */
const MAX_PAGES_PER_SWEEP = 10

/** The pending quorums judged again per page of a sweep. */
const MAX_REJUDGED_PER_SWEEP = 200

/** "This request stays open" — the union member, not a throwaway void. */
const LEFT_OPEN: string | undefined = undefined

type ExpiredRow = AutomationApprovalRow & { readonly runId: string }

/** Resolve one expired request by its timeout; answers its id, or `undefined` when it stays open. */
const expireOne = (
  row: ExpiredRow,
  app: App,
  nowMs: number
): Effect.Effect<string | undefined, ResolveApprovalError, ResolveRequirements> =>
  Effect.gen(function* () {
    const target = yield* loadApprovalRunTarget({ runId: row.runId, approval: row, app })
    const decision = timeoutOutcomeOf(target, nowMs)
    if (decision === undefined) return LEFT_OPEN
    yield* applyApprovalOutcome({
      runId: row.runId,
      approvalId: row.id,
      target,
      decision,
      resolver: { by: 'timeout' },
      app,
    })
    return row.id
  }).pipe(
    // Somebody else resolved it between the read and the claim — a person
    // answering, the on-demand route, or a second server on the same database.
    // The claim refused this sweep, so the run moved on exactly once: nothing
    // to log, nothing to retry.
    Effect.catchTag('ApprovalAlreadyResolved', () => Effect.succeed(LEFT_OPEN))
  )

/** {@link expireOne}, with any failure logged and the request left for the next tick. */
const expireOneOrLeave = (
  row: ExpiredRow,
  app: App,
  nowMs: number
): Effect.Effect<string | undefined, never, ResolveRequirements> =>
  expireOne(row, app, nowMs).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[approval-expiry] expired approval request not resolved', cause, {
          'sovrium.automation.run': row.runId,
        })
      )
    ),
    // effect-swallow: logged above — one request that cannot be resolved (its automation removed from the config, a failed resume) must not keep the others waiting; it is retried on the next tick.
    Effect.catchCause(() => Effect.succeed(LEFT_OPEN))
  )

/** The request rows linked to a run — the only ones a timeout can resolve. */
const linkedToRun = (rows: readonly AutomationApprovalRow[]): readonly ExpiredRow[] =>
  rows.flatMap((row) => (row.runId === null ? [] : [{ ...row, runId: row.runId }]))

/**
 * Sweep one page, then the next past its last row, until a short page, the
 * resolution budget, or the page cap. Answers every id resolved so far.
 */
const sweepPages = (input: {
  readonly app: App
  readonly nowMs: number
  readonly after: { readonly expiresAt: Date; readonly id: string } | undefined
  readonly pagesLeft: number
  readonly resolved: readonly string[]
}): Effect.Effect<readonly string[], AutomationApprovalDatabaseError, ResolveRequirements> =>
  Effect.gen(function* () {
    const { app, nowMs, after } = input
    const repository = yield* AutomationApprovalRepository
    const rows = yield* repository.listExpiredPending({
      now: new Date(nowMs),
      limit: PAGE_SIZE,
      ...(after === undefined ? {} : { after }),
    })
    const resolved = yield* Effect.reduce(
      linkedToRun(rows),
      () => input.resolved,
      (done, row) =>
        done.length >= MAX_RESOLVED_PER_SWEEP
          ? Effect.succeed(done)
          : expireOneOrLeave(row, app, nowMs).pipe(
              Effect.map((id) => (id === undefined ? done : [...done, id]))
            )
    )
    // Every row read has a deadline (the query filters on it); the guard only
    // narrows the type.
    const last = rows.at(-1)
    const cursor =
      last === undefined || last.expiresAt === null
        ? undefined
        : { expiresAt: last.expiresAt, id: last.id }
    const isDone =
      cursor === undefined ||
      rows.length < PAGE_SIZE ||
      resolved.length >= MAX_RESOLVED_PER_SWEEP ||
      input.pagesLeft <= 1
    if (isDone) return resolved
    return yield* sweepPages({
      ...input,
      after: cursor,
      pagesLeft: input.pagesLeft - 1,
      resolved,
    })
  })

/**
 * Judge one pending request requiring a quorum again (`approval-quorum-judgement.ts`):
 * answers its id when it can no longer reach its count and was rejected.
 */
const rejudgeOne = (
  row: AutomationApprovalRow,
  app: App
): Effect.Effect<string | undefined, never, ResolveRequirements> =>
  Effect.gen(function* () {
    if (row.runId === null) return LEFT_OPEN
    const cannotAnswer = yield* cannotAnswerOf(row, app)
    if (cannotAnswer.size === 0) return LEFT_OPEN
    const decided = yield* (yield* AutomationApprovalRepository).rejudgeQuorum({
      requestId: row.id,
      cannotAnswer,
    })
    if (decided === undefined) return LEFT_OPEN
    const target = yield* loadApprovalRunTarget({ runId: row.runId, approval: row, app })
    yield* applyApprovalOutcome({
      runId: row.runId,
      approvalId: row.id,
      target,
      decision: decided,
      resolver: { by: 'quorum' },
      app,
      claimed: true,
    })
    return row.id
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[approval-expiry] pending quorum not judged again', cause, {
          'sovrium.automation.run': row.runId ?? '',
        })
      )
    ),
    // effect-swallow: logged above — one request that cannot be judged must not keep the others waiting; it is judged again on the next tick.
    Effect.catchCause(() => Effect.succeed(LEFT_OPEN))
  )

/**
 * Judge every pending request requiring a quorum again, rejecting those that
 * can no longer reach their count (see the module header): answers their ids.
 * The requests are read a page at a time, oldest first, each page past the
 * last one read, so every pending request is judged, not only the oldest page;
 * at most {@link MAX_PAGES_PER_SWEEP} pages a sweep. One at a time, so two
 * requests of one automation never end side by side.
 */
const rejudgeQuorumRequests = (
  app: App,
  after?: { readonly createdAt: Date; readonly id: string },
  pagesLeft = MAX_PAGES_PER_SWEEP
): Effect.Effect<readonly string[], AutomationApprovalDatabaseError, ResolveRequirements> =>
  Effect.gen(function* () {
    const rows = yield* (yield* AutomationApprovalRepository).listPendingQuorum({
      limit: MAX_REJUDGED_PER_SWEEP,
      ...(after === undefined ? {} : { after }),
    })
    const judged = yield* Effect.forEach(rows, (row) => rejudgeOne(row, app))
    const rejected = judged.flatMap((id) => (id === undefined ? [] : [id]))
    const last = rows.at(-1)
    if (last === undefined || rows.length < MAX_REJUDGED_PER_SWEEP || pagesLeft <= 1)
      return rejected
    const next = { createdAt: last.createdAt, id: last.id }
    return [...rejected, ...(yield* rejudgeQuorumRequests(app, next, pagesLeft - 1))]
  }).pipe(Effect.withSpan('automations.rejudge-quorum-requests'))

/**
 * Resolve every pending request past its deadline by its `onTimeout`, then
 * reject every pending request requiring a quorum that can no longer reach its
 * count, answering the ids resolved, in that order. One at a time, so two
 * requests of one automation never resume side by side.
 */
export const expireAutomationApprovals = (
  app: App
): Effect.Effect<readonly string[], AutomationApprovalDatabaseError, ResolveRequirements> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis
    const expired = yield* sweepPages({
      app,
      nowMs,
      after: undefined,
      pagesLeft: MAX_PAGES_PER_SWEEP,
      resolved: [],
    })
    return [...expired, ...(yield* rejudgeQuorumRequests(app))]
  }).pipe(Effect.withSpan('automations.expire-automation-approvals'))
