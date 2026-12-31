/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * AI-compute write-phase signalling.
 *
 * Runs at the create/update write seam for BOTH dialects. For each AI-compute
 * field that fired on the write it consults the shared baseline guard:
 *
 *   - USER OVERRIDE (`preserve`): the user supplied an explicit value, so the
 *     baseline was NOT recomputed and the field must NOT be refined. We write a
 *     `skipped` status row directly (no provider call, no clobber). This is the
 *     ONLY signal source for the override case — the Postgres trigger
 *     short-circuits before `pg_notify`, so no NOTIFY ever fires for it.
 *
 *   - COMPUTE: the deterministic baseline was written and a refinement should
 *     follow. On SQLite (no NOTIFY listener) the shared worker is enqueued here;
 *     on Postgres the NOTIFY listener invokes the same worker, so this path is a
 *     no-op (the `skipped`-on-override write still runs on both dialects).
 *
 * Both runners are fire-and-forget — they never block the HTTP response (the
 * baseline already shipped). Gated: tables with no AI-compute fields do nothing.
 */

import { Cause, Effect } from 'effect'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AiService } from '@/application/ports/services/ai-service'
import {
  applyBaselineGuard,
  areSourcesEmpty,
  type AiComputeKind,
} from '@/domain/models/app/tables/ai-compute-baseline'
import { showSourcesOf } from '@/domain/models/app/tables/ai-compute-build-request'
import { isTypedAiValue } from '@/domain/models/app/tables/ai-typed-value-service'
import { refusesComputedOutput } from '@/domain/models/app/tables/data-protection-service'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import { refineAiComputeField, type RefineAiComputeFieldInput } from './refine-field'
import { describeRefinementFailure } from './refinement-failure-log'
import type { AiComputeStoreError } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { App, Table } from '@/domain/models/app'
import type { Fields } from '@/domain/models/app/tables/fields'

type AiComputeField = Extract<Fields[number], { readonly type: AiComputeKind }>

const isAiComputeField = (field: Fields[number]): field is AiComputeField =>
  isAiComputeFieldType(field.type)

/** Whether an AI-compute field fires for the given write operation. */
const firesFor = (field: { readonly computeOn?: string }, op: 'insert' | 'update'): boolean => {
  const computeOn = field.computeOn ?? 'create'
  if (computeOn === 'manual') return false
  if (op === 'insert') return computeOn === 'create' || computeOn === 'both'
  return computeOn === 'update' || computeOn === 'both'
}

/** Whether any configured source field changed between `old` and `incoming`. */
const sourceChanged = (
  sourceFields: readonly string[],
  incoming: Readonly<Record<string, unknown>>,
  old: Readonly<Record<string, unknown>> | undefined
): boolean => sourceFields.some((sf) => sf in incoming && incoming[sf] !== old?.[sf])

/** A firing AI-compute field paired with the baseline-guard decision. */
interface FieldDecision {
  readonly field: AiComputeField
  readonly preserved: boolean
}

/**
 * The AI-compute columns the user WROTE BY HAND in this write.
 *
 * Deliberately independent of `computeOn`. `computeOn` answers "should the
 * platform compute this field on this operation" — a question about the WORKER.
 * Whether the value now in the column came from a person is a question about the
 * VALUE, and the two are not the same question. Conflating them would leave a
 * `failed` status beside a user's own sentence: `computeOn` defaults to
 * `create`, so on an update the field would be filtered out before any guard
 * runs, and the status row would not be touched. Four of the seven AI types
 * never declare `computeOn` at all, so that is the common path, not an edge.
 *
 * `isTypedAiValue` is the predicate the in-transaction planner answers with too,
 * so "the user really supplied this" cannot come to mean two different things:
 * on an update, a value equal to the one the field held was not written.
 */
const userAuthoredAiFields = (
  table: Table,
  op: 'insert' | 'update',
  incoming: Readonly<Record<string, unknown>>,
  old: Readonly<Record<string, unknown>> | undefined
): readonly AiComputeField[] =>
  (table.fields ?? [])
    .filter(isAiComputeField)
    .filter(
      (f) =>
        f.name in incoming &&
        isTypedAiValue({ op, kind: f.type, incoming: incoming[f.name], stored: old?.[f.name] })
    )

/** Record `skipped` for a set of fields on one record (idempotent upserts). */
const writeSkippedStatuses = (params: {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string | number
  readonly fields: readonly AiComputeField[]
}): Effect.Effect<void, AiComputeStoreError, AiComputeStatusRepository> =>
  Effect.gen(function* () {
    const { appId, tableName, recordId, fields } = params
    const store = yield* AiComputeStatusRepository
    yield* Effect.forEach(
      fields,
      (field) =>
        store.upsertStatus(
          { appId, tableName, recordId: String(recordId), fieldName: field.name },
          'skipped'
        ),
      { discard: true }
    )
  })

/** One record's user-supplied field map, as the batch write paths carry it. */
export interface AiComputeBatchWrite {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

/**
 * Resolve, for every firing AI-compute field, whether the user's incoming write
 * preserved an explicit value (override → `skipped`) or the baseline was
 * (re)computed (→ refine). Returns `[]` for non-AI tables (gated).
 */
const resolveFieldDecisions = (params: {
  readonly table: Table
  readonly op: 'insert' | 'update'
  readonly incoming: Readonly<Record<string, unknown>>
  readonly old: Readonly<Record<string, unknown>> | undefined
}): readonly FieldDecision[] => {
  const { table, op, incoming, old } = params
  return (table.fields ?? [])
    .filter(isAiComputeField)
    .filter((f) => firesFor(f, op))
    .map((field) => {
      const decision = applyBaselineGuard({
        op,
        kind: field.type,
        incoming: incoming[field.name],
        old: old?.[field.name],
        sourceChanged: sourceChanged(field.sourceFields, incoming, old),
      })
      return { field, preserved: decision.kind === 'preserve' }
    })
}

/**
 * Whether a write hands a firing field a draft to refine: computed rather than
 * typed, and from sources holding text (an emptied source has nothing to send).
 */
const isRefined = (
  decision: FieldDecision,
  authoredNames: ReadonlySet<string>,
  record: Readonly<Record<string, unknown>>
): boolean =>
  !decision.preserved &&
  !authoredNames.has(decision.field.name) &&
  !areSourcesEmpty(decision.field.sourceFields, record)

const buildRefinementInput = (params: {
  readonly app: App
  readonly table: Table
  readonly recordId: string | number
  readonly record: Readonly<Record<string, unknown>>
  readonly field: AiComputeField
}): RefineAiComputeFieldInput => {
  const { app, table, recordId, record, field } = params
  return {
    appId: app.name,
    tableName: table.name,
    recordId: String(recordId),
    fieldName: field.name,
    kind: field.type,
    field,
    baselineValue: record[field.name],
    showSources: showSourcesOf(app, table.name),
    refusesOutput: refusesComputedOutput(table),
  }
}

/**
 * Label a fan-out branch and make it total.
 *
 * Catches both a typed failure of the ai-compute store and a DEFECT, neither of
 * which must escape into whatever fiber ends up carrying this work. Logging it
 * with the branch name is the only diagnosis an operator gets: the write that
 * triggered it has long since answered 200.
 *
 * `Effect.tapCause` sees both channels, so the branch name is attached either
 * way — which is the whole point of the label.
 */
const labelled = <E, R>(
  program: Effect.Effect<unknown, E, R>,
  label: string
): Effect.Effect<void, never, R> =>
  program.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        // Never the error itself: a driver's message can quote the record's values.
        logError(
          `[ai-compute] detached program failed (${label}): ${describeRefinementFailure(Cause.squash(cause))}`
        )
      })
    ),
    // effect-swallow: see the tap above — the cause is logged with its branch
    // name first. This runs after the record write has answered, so there is
    // nobody left to fail.
    Effect.ignore
  )

/**
 * AI-compute write-phase signal fan-out for one persisted record. For each
 * firing field: a user override is recorded as `skipped` (both dialects); a
 * computed field is enqueued to the shared worker on SQLite (Postgres uses the
 * NOTIFY listener). Gated for non-AI tables.
 *
 * RETURNS A DESCRIPTION, NOT A RUNNING FIBER. It does not start its own root
 * fiber per branch — that would detach it from the write that caused it, put it
 * outside its trace, and bind a fresh `AiLive` every time. The caller decides
 * how to detach it, which is the only place that knows whether there is a fiber to fork from
 * (standing rule E1). The record write orchestrations start it in the
 * server's tracked background (`startInTrackedBackground`), so it drains with
 * the server.
 *
 * @param incoming the user-supplied field map for this write (override detection)
 * @param old      the pre-update stored record (UPDATE only)
 * @param record   the persisted record fields (baseline already written)
 */
export const signalAiComputeWritePhase = (params: {
  readonly app: App
  readonly tableName: string
  readonly op: 'insert' | 'update'
  readonly recordId: string | number
  readonly incoming: Readonly<Record<string, unknown>>
  readonly old?: Readonly<Record<string, unknown>> | undefined
  readonly record: Readonly<Record<string, unknown>>
  /** The signed-in person the write was made for; absent for a write no person made. */
  readonly requesterId?: string | undefined
  /** The reviewed fields whose proposal the write accepted: marked `refined` in its transaction. */
  readonly accepted?: ReadonlySet<string>
}): Effect.Effect<void, never, AiService | AiComputeStatusRepository | RefinementPacing> => {
  const { app, tableName, op, recordId, incoming, old, record, requesterId } = params
  const table = findTableByName(app.tables, tableName)
  if (!table) return Effect.void
  const decisions = resolveFieldDecisions({ table, op, incoming, old })

  // A hand-written column is `skipped` whatever its `computeOn` says, so this
  // set is resolved OUTSIDE the `firesFor` filter that produced `decisions`.
  //
  // Only a hand-written value is an override. The guard also answers `preserve`
  // for an UPDATE that changed none of the field's sources, but that write left
  // the column alone: nobody overrode anything, and the field's status (most
  // often a refinement still in flight) is not this write's to touch. Reading that
  // `preserve` as an override would stamp `skipped` over the refinement the moment
  // ANY write reached an unrelated column of the record (an automation step bumping
  // a counter after the user's own edit, for instance). An accepted proposal is not
  // an override: its write already marked it `refined`.
  const accepted = params.accepted ?? new Set<string>()
  const authored = userAuthoredAiFields(table, op, incoming, old)
  const overrides = authored.filter((f) => !accepted.has(f.name))
  const authoredNames = new Set(authored.map((f) => f.name))
  const computed = decisions.filter((d) => isRefined(d, authoredNames, record))

  if (overrides.length === 0 && computed.length === 0) return Effect.void

  // Override → `skipped` (both dialects; the only signal for the override case).
  const overrideBranch =
    overrides.length > 0
      ? labelled(
          writeSkippedStatuses({ appId: app.name, tableName, recordId, fields: overrides }),
          'override-skipped'
        )
      : Effect.void

  // Computed → enqueue the worker only where the store has no listener of its
  // own to refine the write (the store answers which; this phase never asks
  // which database it runs on), and only with a provider to call: with none,
  // nothing refines, as the PostgreSQL listener does not listen. The write's own
  // `pending` mark stays for the boot resume to pick up once one is configured.
  const computedBranch =
    computed.length > 0
      ? labelled(
          Effect.gen(function* () {
            if (!(yield* AiService).isConfigured()) return
            if (!(yield* (yield* AiComputeStatusRepository).refinesWritesInProcess)) return
            yield* Effect.forEach(
              computed.map((d) =>
                buildRefinementInput({ app, table, recordId, record, field: d.field })
              ),
              (input) =>
                refineAiComputeField(requesterId === undefined ? input : { ...input, requesterId }),
              { discard: true }
            )
          }),
          'in-process-refinement-enqueue'
        )
      : Effect.void

  // Fixed-width literal fan-out (2), not data-dependent: the per-branch widths
  // are bounded inside each branch.
  return Effect.all([overrideBranch, computedBranch], { discard: true }).pipe(
    Effect.withSpan('ai-compute.signal-ai-compute-write-phase')
  )
}
