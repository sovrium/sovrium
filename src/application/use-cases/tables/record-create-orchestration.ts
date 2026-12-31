/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE path a single-record create takes, from the fields the caller may
 * write to the last side effect of the write.
 *
 * Every door that files one record into a table — the records API's POST, the
 * MCP create tool, a hosted form, the AI chat and an automation step — runs
 * this program, so a create made over one road cannot carry fewer side
 * effects than the same create made over another. Each road keeps its own
 * authorization and hands this program the caller it already judged.
 *
 * The order is fixed, and the unit tests pin it:
 *
 *  0. clean the values and check their formats (`record-write-values.ts`),
 *     then judge the table's business rules on the row as it will be created
 *  1. merge the SQLite AI-compute baseline into the fields
 *  2. write (as the writer: the system for a signed-out visitor), recording
 *     the table's create webhook deliveries in the same transaction
 *  3. dispatch the table's record-create automations, as the caller
 *  4. deliver the webhook deliveries the write recorded
 *  5. signal the AI-compute write phase, detached — it outlives the request
 *
 * A write that fails runs no side effect and records no delivery. Steps 3–5
 * cannot fail the create: each absorbs its own failures.
 */

import { Effect } from 'effect'
import { afterCommit } from '@/application/ports/contracts/after-commit'
import { refinementRequesterOf } from '@/application/ports/contracts/refinement-requester'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { signalAiComputeWritePhase } from '@/application/use-cases/ai/enqueue-refinement'
import { startInTrackedBackground } from '@/application/use-cases/automations/tracked-background'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import { applyAiComputeBaseline } from '@/domain/models/app/tables/ai-compute-apply-baseline'
import { judgedWriterOf, type RulesWriter } from '@/domain/models/app/tables/rules-writer-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { authorizeBusinessRules } from './permissions/business-rule-gate'
import { storedRowOf } from './record-stored-row'
import { asRecordWrite, deliverRecordWebhooks } from './record-webhook-outbox'
import { checkedWriteValues } from './record-write-values'
import { judgedAsOneWrite } from './write-as-one'
import { createRecordProgram } from './write-record-programs'
import type { LinkReader } from './linked-row-visibility'
import type { StoredRow, UpdateScope } from './record-update-orchestration'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import type {
  DeliveryMode,
  OutboxedWrite,
  RecordWebhookDispatcher,
} from '@/application/ports/services/record-webhook-dispatcher'
import type { TriggerRequester } from '@/application/use-cases/automations/resolve-trigger-data'
import type { TriggerRecordEventInput } from '@/application/use-cases/automations/trigger-record-event'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { App } from '@/domain/models/app'

/** The write's answer: the record as the caller may read it. */
export type CreatedRecord = Effect.Success<ReturnType<typeof createRecordProgram>>

/**
 * Who starts the record automations a write fires, when not the records API's
 * own dispatch — an automation step hands its run's record-event channel,
 * which keeps the depth limit and runs them in the background.
 */
export type RecordAutomationDispatch = (input: TriggerRecordEventInput) => Effect.Effect<void>

/** Everything one create needs to know about the caller and the record. */
export interface RecordCreateInput {
  /** The caller: the session its automations run as. */
  readonly session: Readonly<UserSession>
  /** Who the row is written as, when not the caller (the system, for a signed-out visitor). */
  readonly writer?: Readonly<UserSession>
  readonly app: App
  readonly tableName: string
  /** The validated fields, as the caller asked to write them (pre-baseline). */
  readonly fields: StoredRow
  /** Who names the files the record stores, stated by every road: asked on the values as stored. */
  readonly filesNamedBy: FilesNamedBy
  /** The caller's role, which judges the echo; absent for a write no person made. */
  readonly userRole?: string
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups?: readonly string[]
  /** Whom the table's rules judge the write as, when a caller role judges nothing else of it: an automation's step. */
  readonly rulesWriter?: RulesWriter | undefined
  /**
   * The table's rules were judged for this very record already, as the person
   * who asks for it: the system writes it (the opening of an organisation).
   */
  readonly rulesJudged?: true
  /** The reader a link target is judged as — a visitor's record included. */
  readonly linkReader?: LinkReader
  /** The request origin, for the attachment URLs of the echo. */
  readonly origin?: string
  /** Whether the runtime engine is SQLite, which has no BEFORE trigger for the AI baseline. */
  readonly isSqlite: boolean
  /**
   * Values the record automations read beneath the stored row — a form's
   * answers that no column stores. The row as stored always wins.
   */
  readonly triggerValues?: StoredRow
  /** Whether the write waits for its webhook deliveries; unnamed, the caller's receipt decides. */
  readonly deliveryMode?: DeliveryMode
}

/**
 * The steps the orchestration is made of, each one bound to its port by
 * {@link createRecordWithSideEffects}. Separated so the ORDER is a
 * unit-testable property rather than a reading of the code.
 */
export interface RecordCreateSteps<E, R, RD = never, RA = never> {
  /** Refuse a create the table's business rules forbid. */
  readonly authorizeRules: (fields: StoredRow) => Effect.Effect<void, E, R>
  readonly write: (fields: StoredRow) => Effect.Effect<OutboxedWrite<CreatedRecord>, E, R | RD>
  readonly dispatchAutomations: (input: TriggerRecordEventInput) => Effect.Effect<void, never, RA>
  readonly deliverWebhooks: (deliveryIds: readonly string[]) => Effect.Effect<void, never, RD>
  readonly signalAiCompute: (record: Readonly<CreatedRecord>) => Effect.Effect<void, never, R>
}

/**
 * SQLite has no procedural language, so the AI-compute baseline PostgreSQL
 * computes in a BEFORE trigger is merged into the write here, landing in the
 * SAME insert (the "never empty after write" invariant). No-op on PostgreSQL
 * and for tables without AI-compute fields.
 */
export function mergeCreateAiBaseline(
  { app, tableName }: UpdateScope,
  fields: StoredRow,
  isSqlite: boolean
): StoredRow {
  const table = findTableByName(app.tables, tableName)
  if (!table || !isSqlite) return fields
  return { ...fields, ...applyAiComputeBaseline({ table, op: 'insert', incoming: fields }) }
}

/**
 * Whether the engine merges the AI-compute baseline into a write itself: the
 * backend with no trigger to compute it (SQLite) is the one that refines its
 * writes in process, as the AI-compute store reports.
 */
export const engineMergesAiBaseline = Effect.gen(function* () {
  return yield* (yield* AiComputeStatusRepository).refinesWritesInProcess
}).pipe(Effect.withSpan('tables.engine-merges-ai-baseline'))

/**
 * Who made a records write, as its automations' `trigger.user`: the person
 * and her role. Absent for a signed-out visitor's write, for one the system
 * made, and for one written with no caller role (a form's own authority).
 */
export function recordWriteRequester(
  userId: string,
  userRole: string | undefined
): TriggerRequester | undefined {
  const person = resolveActorUserId(userId)
  return person === undefined || userRole === undefined ? undefined : { id: person, role: userRole }
}

/**
 * The create, in the order the module header documents, over abstract steps.
 * Resolves to the written record as the caller may read it.
 */
export function orchestrateRecordCreate<E, R, RD = never, RA = never>(
  input: Pick<RecordCreateInput, 'app' | 'tableName' | 'fields' | 'isSqlite' | 'triggerValues'> & {
    /** The caller the automations run as — never the writer. */
    readonly userId: string
    /** Who made the write, as the automations' `trigger.user`: absent for a guest. */
    readonly requester?: TriggerRequester
  },
  steps: RecordCreateSteps<E, R, RD, RA>
): Effect.Effect<CreatedRecord, E, R | RD | RA> {
  const { app, tableName } = input
  return Effect.gen(function* () {
    yield* steps.authorizeRules(input.fields)
    const written = yield* steps.write(mergeCreateAiBaseline(input, input.fields, input.isSqlite))
    const record = written.value
    // Started once the write committed: at once, or after the enclosing unit's commit.
    yield* afterCommit(
      Effect.gen(function* () {
        yield* steps.dispatchAutomations({
          app,
          tableName,
          event: 'create',
          record: { ...input.triggerValues, ...storedRowOf(record) },
          userId: input.userId,
          ...(input.requester === undefined ? {} : { requester: input.requester }),
        })
        yield* steps.deliverWebhooks(written.deliveryIds)
        yield* steps.signalAiCompute(record)
      })
    )
    return record
  }).pipe(Effect.withSpan('tables.orchestrate-record-create', { attributes: { tableName } }))
}

/**
 * The rules' step of a create: the row as it will be stored, stamped with the
 * writer, the caller's role read against `exemptRoles`.
 */
const createRulesStep = (input: RecordCreateInput) => (fields: StoredRow) => {
  if (input.rulesJudged === true) return Effect.void
  return authorizeBusinessRules({
    ...{ app: input.app, tableName: input.tableName },
    userId: (input.writer ?? input.session).userId,
    ...judgedWriterOf(input),
    writes: [{ op: 'create', change: fields }],
  })
}

/**
 * One create with every side effect it carries, its record automations started by
 * `dispatchAutomations`: the records API's own dispatch for every road but an
 * automation step, which hands its run's record-event channel (see
 * `record-write-roads.ts`). Its values pass the rules every record write obeys
 * first (`record-write-values.ts`): a `rich-text` value is stored cleaned, a
 * malformed `email` or `url` refuses the create before anything is read or
 * written. Fails with that refusal or the write's own errors.
 */
export function createRecordVia<RA>(
  input: RecordCreateInput,
  dispatchAutomations: (input: TriggerRecordEventInput) => Effect.Effect<void, never, RA>
) {
  const { app, tableName } = input
  return checkedWriteValues(app, tableName, input.fields).pipe(
    Effect.flatMap((fields) =>
      createCheckedRecord({ ...input, fields }, dispatchAutomations).pipe(
        judgedAsOneWrite(app, tableName, (input.writer ?? input.session).userId)
      )
    ),
    Effect.withSpan('tables.create-record-via', { attributes: { tableName: input.tableName } })
  )
}

/** {@link createRecordVia} once its values passed the write value rules. */
function createCheckedRecord<RA>(
  input: RecordCreateInput,
  dispatchAutomations: (input: TriggerRecordEventInput) => Effect.Effect<void, never, RA>
) {
  const { session, app, tableName } = input
  // A signed-out visitor's row is written as the system: no person made it.
  const requester = recordWriteRequester((input.writer ?? session).userId, input.userRole)
  // A signed-out visitor is written as the system, yet her refinements count as the visitors' share.
  const refinementRequester = refinementRequesterOf(session.userId, requester?.id)
  return orchestrateRecordCreate<
    | Effect.Error<ReturnType<typeof createRecordProgram>>
    | Effect.Error<ReturnType<typeof authorizeBusinessRules>>,
    | Effect.Services<ReturnType<typeof createRecordProgram>>
    | Effect.Services<ReturnType<typeof authorizeBusinessRules>>
    | Effect.Services<ReturnType<typeof signalAiComputeWritePhase>>
    | AutomationFiberBridge,
    RecordWebhookDispatcher,
    RA
  >(
    { ...input, userId: session.userId, ...(requester === undefined ? {} : { requester }) },
    {
      authorizeRules: createRulesStep(input),
      write: (fields) =>
        createRecordProgram({
          session: input.writer ?? session,
          tableName,
          fields,
          app,
          filesNamedBy: input.filesNamedBy,
          ...(input.userRole === undefined ? {} : { userRole: input.userRole }),
          ...(input.userGroups === undefined ? {} : { userGroups: input.userGroups }),
          ...(input.origin === undefined ? {} : { origin: input.origin }),
          ...(input.linkReader === undefined ? {} : { linkReader: input.linkReader }),
        }).pipe(asRecordWrite(app, tableName, refinementRequester, { incoming: input.fields })),
      dispatchAutomations,
      deliverWebhooks: (deliveryIds) => deliverRecordWebhooks(app, deliveryIds, input.deliveryMode),
      // In the tracked background: the enqueue and its status writes outlive
      // the request, drain with the server, and read the same `AiService` this
      // program was provided. A user override is
      // recorded as `skipped` on both engines (the PostgreSQL trigger
      // short-circuits before NOTIFY); a computed field is enqueued on SQLite.
      signalAiCompute: (record) =>
        startInTrackedBackground(
          'ai-compute',
          signalAiComputeWritePhase({
            app,
            tableName,
            op: 'insert',
            recordId: record.id,
            // The incoming map for override detection is the caller's own, pre-baseline.
            incoming: input.fields,
            record: record.fields,
            requesterId: refinementRequester,
          })
        ),
    }
  ).pipe(Effect.withSpan('tables.create-record-with-side-effects', { attributes: { tableName } }))
}
