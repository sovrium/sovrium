/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Record-API `_aiCompute` projection (the real-AI-provider rule for AI-compute fields, design §3 Option C).
 *
 * The read surface for the observable refinement signal: a top-level
 * `_aiCompute: { <field>: { status, error? } }` block on a record response,
 * backed by a read of `system.ai_compute_status`. Specs poll this for an
 * EXPLICIT terminal state (never racing on the stored value).
 *
 * GATED: a table with zero AI-compute fields produces `undefined` (the block is
 * omitted entirely) and never touches the status table — non-AI tables pay
 * nothing.
 */

import { Effect } from 'effect'
import {
  AiComputeStatusRepository,
  type AiComputeFieldStatus,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import {
  AI_PROVIDER_NOT_CONFIGURED_MESSAGE,
  AiService,
} from '@/application/ports/services/ai-service'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import { mayReadProposal } from '@/domain/models/app/tables/ai-review-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'
import type { PermissionCaller } from '@/domain/models/app/auth/permission-evaluation'

/**
 * What reading the projection requires: the status store, and the AI provider
 * whose absence turns a stored `pending` into `failed`.
 */
export type AiComputeProjectionServices = AiComputeStatusRepository | AiService

/** The `_aiCompute` projection value: a status entry per AI-compute field. */
export type AiComputeProjection = Record<
  string,
  { readonly status: string; readonly error?: string; readonly proposal?: string }
>

/**
 * Whether the projection carries a reviewed field's waiting proposal TEXT
 * (`withProposals`). OFF unless asked: only the records API's reads (single,
 * list, view) ask, for the reader the projection is narrowed to, and even
 * then only a signed-in person gets it (never a visitor, a guest, or any
 * reader of an app with no `auth` block). Every other
 * output (an automation step, a webhook, a live update, a table tool, an
 * export of the table) gets the status without the text.
 */
export type ProjectionCaller = PermissionCaller & {
  readonly withProposals?: boolean
  /** The reader's session: a proposal's text goes to a signed-in person only. */
  readonly session?: { readonly userId: string } | undefined
}

/** The caller a records read narrows the projection to, the proposal text only if the read asks. */
export const projectionCallerOf = (config: {
  readonly session: { readonly userId: string }
  readonly userRole: string
  readonly userGroups?: readonly string[] | undefined
  readonly withProposals?: boolean | undefined
}): ProjectionCaller => ({
  session: config.session,
  role: config.userRole,
  groups: config.userGroups ?? [],
  withProposals: config.withProposals === true,
})

/** Whether the projection carries proposal text: asked for, and for a signed-in person. */
const carriesProposalText = (caller: ProjectionCaller): boolean =>
  caller.withProposals === true && resolveActorUserId(caller.session?.userId) !== undefined

/** Whether a table declares ANY AI-compute field (the projection gate). */
export const tableHasAiComputeFields = (app: App, tableName: string): boolean => {
  const table = findTableByName(app.tables, tableName)
  return (table?.fields ?? []).some((f) => isAiComputeFieldType(f.type))
}

/**
 * One field's entry. A waiting proposal's text is carried only when the
 * reader may read it (the field and every source): otherwise she learns that
 * one waits, never what it says.
 */
const toProjectionEntry = (
  status: AiComputeFieldStatus,
  readsProposal: boolean
): { readonly status: string; readonly error?: string; readonly proposal?: string } => ({
  status: status.status,
  ...(status.error !== undefined ? { error: status.error } : {}),
  ...(status.proposal !== undefined && readsProposal ? { proposal: status.proposal } : {}),
})

/** What a reader may see of a record's statuses: the field, and the proposal's text. */
interface ProjectionReader {
  readonly isReadable: (field: string) => boolean
  readonly readsProposal: (field: string) => boolean
}

const toProjection = (
  forRecord: Readonly<Record<string, AiComputeFieldStatus>> | undefined,
  reader: ProjectionReader
): Readonly<AiComputeProjection> | undefined => {
  const readable = Object.entries(forRecord ?? {}).filter(([field]) => reader.isReadable(field))
  if (readable.length === 0) return undefined
  return Object.fromEntries(
    readable.map(([field, status]) => [
      field,
      toProjectionEntry(status, reader.readsProposal(field)),
    ])
  )
}

/**
 * The statuses as read while no AI provider is configured: a `pending` field
 * will not be refined until one is, so it reads `failed`, with the error a
 * refinement would have met. Every other status reads as stored, and the
 * stored mark is left alone, so the boot resume finds it once a provider is set.
 */
const withoutProvider = (
  forRecord: Readonly<Record<string, AiComputeFieldStatus>>
): Readonly<Record<string, AiComputeFieldStatus>> =>
  Object.fromEntries(
    Object.entries(forRecord).map(([field, status]) => [
      field,
      status.status === 'pending'
        ? { ...status, status: 'failed' as const, error: AI_PROVIDER_NOT_CONFIGURED_MESSAGE }
        : status,
    ])
  )

/**
 * Build the `_aiCompute` projection for a BATCH of records in ONE status read.
 * Returns a `String(recordId) → projection` map holding an entry only for the
 * records that actually have status rows; a record absent from the map carries
 * no block at all (the same "omit rather than send an empty object" contract
 * the single-record path has always had).
 *
 * GATED FIRST: a table with no AI-compute field returns an empty map without
 * touching `system.ai_compute_status`, so a non-AI list page costs nothing.
 * The read itself is a single `WHERE record_id IN (…)` — the repository has
 * always accepted a batch, it was simply only ever called with one id.
 *
 * NARROWED TO THE READER: a status entry names its field and may carry the
 * provider's error text, so an entry survives only for a field `caller` may
 * read — the same predicate that strips the field's value from the record. A
 * reader who cannot see a field cannot see whether, or why, its refinement
 * failed either.
 *
 * NO PROVIDER, NO PENDING: while no AI provider is configured a stored
 * `pending` reads `failed`, naming the missing provider ({@link withoutProvider}).
 *
 * The returned Effect never fails — and now actually does not. The status read
 * used to run under `Effect.promise`, so the `never` was a claim rather than a
 * fact: a rejecting read became a defect and took down the whole record-list
 * response that this decoration hangs off. The read is typed, logged, and
 * degraded to "no projections", which is the same thing a caller sees for a
 * table whose worker has not run yet.
 */
export const buildAiComputeProjections = (
  app: App,
  tableName: string,
  recordIds: readonly (string | number)[],
  caller: ProjectionCaller
): Effect.Effect<ReadonlyMap<string, AiComputeProjection>, never, AiComputeProjectionServices> =>
  Effect.gen(function* () {
    if (recordIds.length === 0) return new Map()
    if (!tableHasAiComputeFields(app, tableName)) return new Map()
    const store = yield* AiComputeStatusRepository
    const statuses = yield* store
      .readStatusesForRecords(app.name, tableName, recordIds)
      .pipe(degradeStatusRead(tableName, (): StoredStatuses => new Map()))
    return yield* projectStatuses(app, tableName, caller, statuses)
  }).pipe(Effect.withSpan('ai-compute.build-ai-compute-projections'))

/** Every status of a set of records, by record id then field name. */
type StoredStatuses = ReadonlyMap<string, Readonly<Record<string, AiComputeFieldStatus>>>

/**
 * A failed status read is logged and degraded to `fallback`: the statuses are
 * a decoration on a record read, so losing them reads as the pre-worker state
 * rather than failing a read the user did ask for.
 */
const degradeStatusRead =
  <B>(tableName: string, fallback: () => B) =>
  <A, E>(read: Effect.Effect<A, E>): Effect.Effect<A | B> =>
    read.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          logError('[ai-compute] status projection read failed', cause, { tableName })
        })
      ),
      // effect-swallow: see the tap above — the cause is logged first.
      Effect.orElseSucceed(fallback)
    )

/** The projections of stored statuses, narrowed to the reader, a pending one failed without a provider. */
const projectStatuses = (
  app: App,
  tableName: string,
  caller: ProjectionCaller,
  statuses: StoredStatuses
): Effect.Effect<ReadonlyMap<string, AiComputeProjection>, never, AiService> => {
  const reader: ProjectionReader = {
    isReadable: (field) => isFieldReadableByCaller(app, tableName, caller, field),
    readsProposal: (field) =>
      carriesProposalText(caller) && mayReadProposal(app, tableName, caller, field),
  }
  return Effect.gen(function* () {
    const providerMissing = !(yield* AiService).isConfigured()
    return new Map(
      [...statuses.entries()].flatMap(([recordId, stored]) => {
        const forRecord = providerMissing ? withoutProvider(stored) : stored
        const projection = toProjection(forRecord, reader)
        return projection ? [[recordId, projection] as const] : []
      })
    )
  })
}

/** The table's AI-field names, as its columns are named. */
const aiFieldNamesOf = (app: App, tableName: string): readonly string[] =>
  (findTableByName(app.tables, tableName)?.fields ?? [])
    .filter((field) => isAiComputeFieldType(field.type))
    .map((field) => field.name)

/**
 * The `_aiCompute` projections of a page of `rows` already read, and the rows
 * with each AI field's value taken from the SAME statement as its status. A
 * refinement commits its value and its `refined` status together, so a status
 * and a value read in one statement always agree: a page never reports a field
 * `refined` beside an older value, and the page's ids come from its own rows,
 * never from a second pass over its filter. Only the AI fields the row
 * carries are replaced; a table with no AI-compute field reads nothing.
 */
export const projectionsWithRows = (
  app: App,
  tableName: string,
  caller: ProjectionCaller,
  rows: readonly Readonly<Record<string, unknown>>[]
): Effect.Effect<
  {
    readonly rows: readonly Readonly<Record<string, unknown>>[]
    readonly projections: ReadonlyMap<string, AiComputeProjection>
  },
  never,
  AiComputeProjectionServices
> =>
  Effect.gen(function* () {
    const fields = aiFieldNamesOf(app, tableName)
    if (rows.length === 0 || fields.length === 0) return { rows, projections: new Map() }
    const store = yield* AiComputeStatusRepository
    const ids = rows.map((row) => row['id'] as string | number)
    const read = yield* store
      .readStatusesWithValues(app.name, tableName, ids, fields)
      .pipe(degradeStatusRead(tableName, () => undefined))
    // The read failed: no statuses, so no value can be reported against an older one.
    if (read === undefined) return { rows, projections: new Map() }
    const current = rows.map((row) => {
      const values = read.values.get(String(row['id']))
      if (values === undefined) return row
      const carried = fields.filter((field) => field in row)
      return { ...row, ...Object.fromEntries(carried.map((field) => [field, values[field]])) }
    })
    return {
      rows: current,
      projections: yield* projectStatuses(app, tableName, caller, read.statuses),
    }
  }).pipe(Effect.withSpan('ai-compute.projections-with-rows'))
