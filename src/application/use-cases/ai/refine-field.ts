/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared async AI-compute refinement worker.
 *
 * One reusable worker invoked by BOTH engines — the only per-engine difference
 * is the trigger mechanism (Postgres NOTIFY listener vs SQLite post-write
 * `Effect.tap`), not the refinement logic, the override re-check, the status
 * writes, or the provider call. DRY across dialects.
 *
 * Lifecycle (writes to `system.ai_compute_status`):
 *   1. Idempotency guard — skip if a fresh `pending` is already in flight;
 *      otherwise UPSERT `pending` (attempt+1).
 *   2. Build the per-kind chat request and call `AiService.chat`, within the
 *      app's refinement pace (`refinement-pacing.ts`: bounded in flight and per
 *      window, queued) — the turn itself is `refinement-turn.ts`.
 *   3. Override re-check — re-read the stored value; if the user set/edited it
 *      since enqueue (differs from baseline, not worker-written), mark `skipped`
 *      and DO NOT clobber.
 *   4. Write the refined value back ORIGIN-MARKED (realtime broadcasts,
 *      automations/webhooks do NOT re-fire — structural), UPSERT `refined`.
 *   5. Provider failure → baseline stays, UPSERT `failed` + error. The original
 *      write already returned 2xx; refinement is best-effort.
 */

import { Effect } from 'effect'
import {
  AiComputeStatusRepository,
  type AiComputeStoreError,
  type RefinementSnapshot,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import { isDatabaseRefusal } from '@/domain/errors/driver-failure'
import { areSourcesEmpty } from '@/domain/models/app/tables/ai-compute-baseline'
import {
  fitRefinedValue,
  refinementRequestOf,
} from '@/domain/models/app/tables/ai-compute-build-request'
import {
  normalizeForCompare,
  parseRefinedValue,
} from '@/domain/models/app/tables/ai-compute-refined-reply'
import {
  reviewedProposalOf,
  UNSHAPED_REPLY_ERROR,
} from '@/domain/models/app/tables/ai-review-service'
import { logDebug, logError } from '@/infrastructure/logging/logger'
import { failedAtProposalCeiling } from './proposal-ceiling'
import { describeRefinementFailure, REFUSED_WRITE_BACK_ERROR } from './refinement-failure-log'
import { callInTurn, type RefinementTurn } from './refinement-turn'
import type {
  RefineAiComputeFieldInput,
  RefineOutcome,
} from '@/application/ports/contracts/ai-compute-refine'
import type { AiService } from '@/application/ports/services/ai-service'

export type { RefineAiComputeFieldInput }

/** The status-table key for a refinement target. */
interface RefineKey {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string
  readonly fieldName: string
}

/** One step of a refinement, on the store, the provider and the app's pace. */
type RefineStep = Readonly<
  Effect.Effect<
    RefineOutcome,
    AiComputeStoreError,
    AiService | AiComputeStatusRepository | RefinementPacing
  >
>

/** How many times one refinement starts again after its source changed under it. */
const MAX_RESTARTS = 2

/** Whether the record's sources are still the ones a refinement read. */
const sameSources = (a: RefinementSnapshot, b: RefinementSnapshot): boolean =>
  Object.entries(a.sources).every(([field, text]) => b.sources[field] === text)

/**
 * A refinement whose write-back found the record changed. Its sources the
 * same: a person edited the field itself, which is never overwritten
 * (`skipped`). Its sources changed: the refinement is superseded and writes
 * nothing. A newer refinement waiting for its turn refines the new source; with
 * none (a write that refines nothing, or one whose request is still on its way
 * with the field's value untouched), this one starts again from the record as
 * it now stands, at most {@link MAX_RESTARTS} times.
 */
const whenOvertaken = (run: RefinementRun, read: RefinementSnapshot): RefineStep =>
  Effect.gen(function* () {
    const { input, key, attempt } = run
    const store = yield* AiComputeStatusRepository
    const now = yield* store.readSnapshot(
      input.tableName,
      input.recordId,
      input.fieldName,
      input.field.sourceFields
    )
    if (now === undefined) return yield* forgetGone(key)
    if (sameSources(read, now)) {
      yield* store.upsertStatus(key, 'skipped', { attempt })
      return 'skipped'
    }
    const untouched = normalizeForCompare(now.value) === normalizeForCompare(read.value)
    if (!untouched || run.restarts >= MAX_RESTARTS || (yield* store.hasSuccessor(key))) {
      return 'noop'
    }
    return yield* refineOnce({ ...input, baselineValue: now.value }, run.restarts + 1)
  })

/**
 * A record gone for good while its refinement was under way leaves no status:
 * the `pending` mark written before its turn goes too. The delete paths remove
 * it with the record; one removed another way (a foreign-key cascade, plain
 * SQL) would otherwise keep it forever. A record whose sources were emptied
 * meanwhile leaves none either: an empty field has no status.
 */
const forgetGone = (
  key: RefineKey
): Effect.Effect<RefineOutcome, AiComputeStoreError, AiComputeStatusRepository> =>
  Effect.flatMap(AiComputeStatusRepository, (store) => store.deleteStatus(key)).pipe(
    Effect.as('noop' as const)
  )

/** One refinement in progress: what it is for, its attempt number, how often it restarted. */
interface RefinementRun {
  readonly input: RefineAiComputeFieldInput
  readonly key: RefineKey
  readonly attempt: number
  readonly restarts: number
}

/**
 * Store the provider's reply, in ONE conditional statement that holds only
 * while the record's sources and the field's value are still what the
 * refinement read; then mark `refined`. A malformed reply for a structured
 * kind is `failed` and keeps the baseline.
 */
const applyRefinement = (
  run: RefinementRun,
  read: RefinementSnapshot,
  content: string
): RefineStep =>
  Effect.gen(function* () {
    const store = yield* AiComputeStatusRepository
    const { input, key, attempt } = run
    const { tableName, recordId, fieldName, kind, appId } = input
    const refined = parseRefinedValue(kind, content)
    if (refined === undefined) {
      yield* store.upsertStatus(key, 'failed', { attempt, error: UNSHAPED_REPLY_ERROR })
      return 'failed'
    }
    const { config } = refinementRequestOf(input.field, input.showSources(read.sourceValues))
    const value = fitRefinedValue(kind, refined, config)
    if (input.refusesOutput(fieldName, value)) {
      yield* store.upsertStatus(key, 'failed', {
        attempt,
        error: "The output holds a value the table's data-protection rules block",
      })
      return 'failed'
    }
    if (input.field.review === true) return yield* holdProposal(run, read, value)
    // `refined` commits in the value's own transaction, never apart from it.
    const written = yield* store
      .writeBack({
        ...{ appId, tableName, recordId, fieldName, value },
        ...{ expected: read, attempt },
      })
      .pipe(Effect.result)
    // Only a refusal is final; a transient failure leaves `pending` for the boot's resume.
    if (written._tag === 'Failure' && !isDatabaseRefusal(written.failure)) {
      return yield* written.failure
    }
    if (written._tag === 'Failure') return yield* refusedWriteBack(run, written.failure)
    return written.success ? 'refined' : yield* whenOvertaken(run, read)
  })

/**
 * A reviewed field's answer: held as a proposal beside the record, the record
 * itself never written. Held only while the record's sources are still the
 * ones the answer was computed from; a source changed meanwhile is a newer
 * proposal's to make.
 */
const holdProposal = (run: RefinementRun, read: RefinementSnapshot, value: unknown): RefineStep =>
  Effect.gen(function* () {
    const { input, key, attempt } = run
    const store = yield* AiComputeStatusRepository
    // An answer the field's type refuses, or over the size limit, is no proposal.
    const held = reviewedProposalOf(input.field, input.kind, value)
    if ('error' in held) {
      yield* store.upsertStatus(key, 'failed', { attempt, error: held.error })
      return 'failed' as const
    }
    const now = yield* store.readSnapshot(
      input.tableName,
      input.recordId,
      input.fieldName,
      input.field.sourceFields
    )
    if (now === undefined) return yield* forgetGone(key)
    if (
      !sameSources(read, now) ||
      normalizeForCompare(now.value) !== normalizeForCompare(read.value)
    ) {
      return yield* whenOvertaken(run, read)
    }
    yield* store.upsertProposal(key, held.proposal, attempt)
    return 'proposed' as const
  })

/**
 * The database refused the refined value (a constraint or a trigger of the
 * operator's own, say): the field reads `failed` and keeps its first draft, and
 * the log names the table, the field, the record and the database's code,
 * never the record's content or the refined text.
 */
const refusedWriteBack = (
  run: RefinementRun,
  error: Readonly<AiComputeStoreError>
): Effect.Effect<RefineOutcome, AiComputeStoreError, AiComputeStatusRepository> =>
  Effect.gen(function* () {
    const { input, key, attempt } = run
    yield* Effect.sync(() =>
      logError(
        `[ai-compute] refined value refused for ${input.tableName}.${input.fieldName}, record ${input.recordId}: ${describeRefinementFailure(error)}`
      )
    )
    const store = yield* AiComputeStatusRepository
    yield* store.upsertStatus(key, 'failed', { attempt, error: REFUSED_WRITE_BACK_ERROR })
    return 'failed' as const
  })

/**
 * A provider refusal: `failed`, unless the source changed meanwhile, in which
 * case the refusal is about text the record no longer holds.
 */
const applyFailure = (run: RefinementRun, read: RefinementSnapshot, message: string): RefineStep =>
  Effect.gen(function* () {
    const { input, key, attempt } = run
    logDebug(`[ai-compute] refinement failed for ${input.tableName}.${input.fieldName}: ${message}`)
    const store = yield* AiComputeStatusRepository
    const now = yield* store.readSnapshot(
      input.tableName,
      input.recordId,
      input.fieldName,
      input.field.sourceFields
    )
    // A record deleted for good meanwhile gets no status.
    if (now === undefined) return yield* forgetGone(key)
    if (!sameSources(read, now)) return yield* whenOvertaken(run, read)
    yield* store.upsertStatus(key, 'failed', { attempt, error: message })
    return 'failed'
  })

/**
 * The record a refinement starts from: as the request's own reader saw it,
 * else as it stands now. A stale one is safe: the write-back holds only on the
 * record it was read from, and a refinement overtaken reads again.
 */
const startingRead = (
  input: RefineAiComputeFieldInput,
  restarts: number
): Effect.Effect<RefinementSnapshot | undefined, AiComputeStoreError, AiComputeStatusRepository> =>
  restarts === 0 && input.readAtStart !== undefined
    ? Effect.succeed(input.readAtStart)
    : Effect.flatMap(AiComputeStatusRepository, (store) =>
        store.readSnapshot(
          input.tableName,
          input.recordId,
          input.fieldName,
          input.field.sourceFields
        )
      )

/**
 * One refinement, from the record as it stands when it starts: the stored
 * value is still the write's baseline (else a person edited it: `skipped`,
 * unless a refinement already refined these very sources), then `pending`,
 * the provider call within the app's pace, and the conditional write-back.
 */
const refineOnce = (input: RefineAiComputeFieldInput, restarts: number): RefineStep =>
  Effect.gen(function* () {
    const store = yield* AiComputeStatusRepository
    const { tableName, recordId, fieldName, baselineValue, appId } = input
    const key: RefineKey = { appId, tableName, recordId, fieldName }
    const existing = yield* store.readStatus(key)
    const read = yield* startingRead(input, restarts)
    if (read === undefined) return 'noop'
    // A source emptied since the write has no draft and so no status: an empty field has none.
    if (areSourcesEmpty(input.field.sourceFields, read.sources)) return yield* forgetGone(key)
    if (normalizeForCompare(read.value) !== normalizeForCompare(baselineValue)) {
      if (existing?.status === 'refined') return 'noop'
      yield* store.upsertStatus(key, 'skipped', existing ? { attempt: existing.attempt } : {})
      return 'skipped'
    }
    const attempt = (existing?.attempt ?? 0) + 1
    // Checked before any provider call: at the ceiling, nothing is sent.
    if (yield* failedAtProposalCeiling(input.field.review === true, key, attempt)) return 'failed'
    yield* store.upsertStatus(key, 'pending', { attempt })
    const run: RefinementRun = { input, key, attempt, restarts }
    // Queued behind its writer's share and the app's pace (in-flight and
    // per-window bounds), never dropped. The record is read again once its
    // turn comes, right before the provider call: one deleted for good while it
    // waited is never sent, and its statuses went with it.
    const pacing = yield* RefinementPacing
    const turn = yield* pacing.pace(appId, yield* ProcessEnv, callInTurn(input), {
      requesterId: input.requesterId,
    })
    return yield* settleTurn(run, turn)
  })

/** A turn's end: no status if gone or emptied, the mark kept if trashed, `skipped` if nothing to ask. */
const settleTurn = (run: RefinementRun, turn: RefinementTurn): RefineStep => {
  if (turn._tag === 'gone' || turn._tag === 'emptied') return forgetGone(run.key)
  if (turn._tag === 'trashed') return Effect.succeed('noop' as const) // owed: resumed once restored
  if (turn._tag === 'no-request') {
    return Effect.flatMap(AiComputeStatusRepository, (store) =>
      store.upsertStatus(run.key, 'skipped', { attempt: run.attempt })
    ).pipe(Effect.as('skipped' as const))
  }
  return turn.reply._tag === 'Failure'
    ? applyFailure(run, turn.read, turn.reply.failure.message)
    : applyRefinement(run, turn.read, turn.reply.success.content)
}

/**
 * Run the refinement for a single AI-compute field, in its turn: at most one
 * refinement of a field runs at a time in this process, a request arriving
 * meanwhile waits for it, and a newer one replaces a waiting one (`noop`). A
 * request is therefore never lost to an earlier refinement still running, and
 * whichever refinement reads the latest sources is the one that writes.
 *
 * Best-effort with respect to the PROVIDER: a chat call that fails is recorded
 * as `failed`. It is NOT best-effort with respect to the status store: a
 * failure there is declared as {@link AiComputeStoreError} and logged by the
 * callers.
 */
export const refineAiComputeField = (input: RefineAiComputeFieldInput): RefineStep =>
  Effect.gen(function* () {
    const store = yield* AiComputeStatusRepository
    const { appId, tableName, recordId, fieldName } = input
    const outcome = yield* store.inTurn(
      { appId, tableName, recordId, fieldName },
      refineOnce(input, 0)
    )
    return outcome ?? 'noop'
  }).pipe(Effect.withSpan('ai-compute.refine-ai-compute-field'))
