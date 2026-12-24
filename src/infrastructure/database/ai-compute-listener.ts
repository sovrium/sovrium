/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect, Layer } from 'effect'
import {
  AiComputeStatusRepository,
  type AiComputeStoreError,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AiService } from '@/application/ports/services/ai-service'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { driverErrorCodeOf } from '@/domain/errors/driver-failure'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { areSourcesEmpty } from '@/domain/models/app/tables/ai-compute-baseline'
import { showSourcesOf } from '@/domain/models/app/tables/ai-compute-build-request'
import { refusesComputedOutput } from '@/domain/models/app/tables/data-protection-service'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { AiLive } from '@/infrastructure/ai/layer'
import { RefinementPacingLive } from '@/infrastructure/ai/refinement-pacing-live'
import {
  fingerprintOfPayload,
  requesterOfPayload,
} from '@/infrastructure/database/ai-compute-trigger-payload'
import {
  readRefinementRow,
  type RefinementRow,
} from '@/infrastructure/database/ai-compute-writeback'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { isAiComputeFieldType } from '@/infrastructure/database/generators/ai-field-triggers'
import { getPhysicalTableName } from '@/infrastructure/database/lookup/lookup-field-kinds'
import { AiComputeStatusRepositoryLive } from '@/infrastructure/database/repositories/ai/ai-compute-status-repository-live'
import { logDebug, logError } from '@/infrastructure/logging/logger'
import { ServerState, type ServerStateShape } from '@/infrastructure/server/server-state'
import {
  makePgNotifyListenerLayer,
  type PgNotifyListenerDriver,
  type PgNotifyListenerStatus,
  type PgNotifySubscription,
} from './pg-notify-listener'
import type {
  AiComputeRefine,
  RefineAiComputeFieldInput,
} from '@/application/ports/contracts/ai-compute-refine'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { App, Table } from '@/domain/models/app'
import type { AiComputeKind } from '@/domain/models/app/tables/ai-compute-baseline'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { Scope } from 'effect'

type AiComputeField = Extract<Fields[number], { readonly type: AiComputeKind }>

/**
 * Payload emitted by the ai-* compute triggers via pg_notify.
 *
 * It names the work and carries no value read from the record but its id:
 * PostgreSQL refuses a notification over 8000 bytes by failing the write that
 * sent it. `record_id` locates the row (the trigger is a BEFORE INSERT/UPDATE
 * trigger, so `NEW.id` is already populated); `baseline_fingerprint` is the
 * `md5` of the baseline the trigger wrote, so a stored value a person edited
 * since is told apart without carrying the value. The refinement reads its
 * source from the row, and its config from the running app.
 */
interface AiComputePayload {
  readonly table: string
  readonly field: string
  readonly record_id?: string | number | null
}

/** Channel name for AI-compute refinement notifications. */
const CHANNEL = 'sovrium_ai_compute'

/**
 * AI Compute Listener (the real-AI-provider rule for AI-compute fields — baseline-then-refined).
 *
 * Subscribes to the PostgreSQL `sovrium_ai_compute` channel. The trigger writes
 * the deterministic baseline synchronously inside the INSERT/UPDATE transaction;
 * after it commits, `pg_notify` emits the payload (table/field/record_id/source/
 * config). This listener forwards each event to the shared async worker
 * (`refineAiComputeField`), which calls the real provider and writes the refined
 * value back ORIGIN-MARKED (realtime broadcasts; automations/webhooks do NOT
 * re-fire). The worker shares the override re-check, status writes, and provider
 * call with the SQLite `Effect.tap` path — the only engine difference is the
 * trigger mechanism (NOTIFY vs tap).
 *
 * PostgreSQL cannot make outbound HTTP calls from PL/pgSQL, so splitting the
 * work keeps the INSERT fully synchronous while the refinement runs out-of-band.
 *
 * SQLite has no PL/pgSQL triggers / `pg_notify` / `LISTEN`, so this listener is
 * a PostgreSQL-only feature; the SQLite refinement is enqueued from the write
 * seam directly.
 *
 * The connection itself — a scoped `Bun.SQL` client, `LISTEN`/`UNLISTEN`, the
 * connect deadline — is `makePgNotifyListenerLayer` (`pg-notify-listener.ts`),
 * shared with the knowledge listener; this module keeps the gate and the
 * payload handling.
 */
export class AiComputeListener extends Context.Service<AiComputeListener, PgNotifyListenerStatus>()(
  'AiComputeListener'
) {}

/**
 * Does this app have any reason to listen?
 *
 * A Postgres URL, at least one AI-compute field in the schema, and a
 * configured AI provider. Each miss is a silent skip — the synchronous
 * PL/pgSQL trigger still writes the baseline, so an unconfigured provider
 * degrades rather than fails.
 */
const shouldListen = (
  app: App | undefined,
  refine: AiComputeRefine
): Effect.Effect<PgNotifySubscription | undefined, never, Database | ServerState | Scope.Scope> =>
  Effect.gen(function* () {
    if (app === undefined) return undefined
    // The listener needs PL/pgSQL triggers + `pg_notify` — Postgres only.
    const dialect = parseDatabaseDialectConfig(yield* ProcessEnv)
    if (dialect.dialect !== 'postgres' || !dialect.databaseUrl) return undefined
    const hasAiComputeField = (app.tables ?? []).some((table) =>
      table.fields.some((field) => isAiComputeFieldType(field.type))
    )
    if (!hasAiComputeField) return undefined
    const aiService = yield* AiService
    if (!aiService.isConfigured()) return undefined
    // Flipped when the listener's scope closes, which is before the `Database`
    // it depends on is released: a refinement still waiting on its provider at
    // that point finishes against a pool that is about to close.
    const lifetime = { stopped: false }
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        lifetime.stopped = true
      })
    )
    const held: HeldServices = {
      database: yield* Database,
      state: yield* ServerState,
      hasStopped: () => lifetime.stopped,
    }
    return {
      databaseUrl: dialect.databaseUrl,
      onPayload: (raw: string) => handlePayload(refine, held, app, raw),
    }
  }).pipe(Effect.provide(AiLive))

/**
 * The driver boundary, injectable so the acquire/release contract can be unit
 * tested without `mock.module`. Nothing in production passes a driver.
 */
export type AiComputeListenerDriver = PgNotifyListenerDriver

/**
 * The live listener, scoped to the layer that builds it.
 *
 * `app` is optional so the layer is nameable from a runtime built without a
 * config (`createDomainRuntime(undefined)`, which the unit tests use): with no
 * app there is nothing to listen for, and the layer resolves inert.
 *
 * `refine` is the application's refinement worker (`refineAiComputeField`),
 * handed in by the server's composition root so this listener imports no
 * use-case of its own. The status store reads the `Database` of the runtime
 * that holds the listener, so a payload landing after a stop reopens nothing,
 * and takes its turns and its pace from that server's own state (`ServerState`).
 */
export const makeAiComputeListenerLayer = (
  app: App | undefined,
  refine: AiComputeRefine,
  driver?: AiComputeListenerDriver
): Layer.Layer<AiComputeListener, never, Database | ServerState> =>
  makePgNotifyListenerLayer(AiComputeListener, {
    channel: CHANNEL,
    label: '[ai-compute]',
    shouldListen: shouldListen(app, refine),
    // Silent beyond a debug line — the synchronous trigger still computes values without us.
    onOpenFailure: () => logDebug('[ai-compute] listener could not connect — baseline only'),
    ...(driver === undefined ? {} : { driver }),
  })

/** The AI-compute field a notification names, and its table, as the running config declares them. */
const declaredField = (
  app: App,
  payload: AiComputePayload
): { readonly table: Table; readonly field: AiComputeField } | undefined => {
  const table = (app.tables ?? []).find(
    (candidate) =>
      sanitizeTableName(candidate.name) === payload.table ||
      getPhysicalTableName(candidate) === payload.table
  )
  const field = table?.fields.find(
    (candidate): candidate is AiComputeField =>
      candidate.name === payload.field && isAiComputeFieldType(candidate.type)
  )
  return table === undefined || field === undefined ? undefined : { table, field }
}

/** What a notification resolves to: a refinement to run, or a reason to run none. */
export type NotificationWork =
  | { readonly _tag: 'refine'; readonly input: RefineAiComputeFieldInput }
  | { readonly _tag: 'skipped'; readonly key: RefinementKey }
  | { readonly _tag: 'emptied'; readonly key: RefinementKey }
  | { readonly _tag: 'none' }

/** The status-table key of one refinement. */
interface RefinementKey {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string
  readonly fieldName: string
}

/**
 * Resolve one notification against the running config and the row as it is
 * now. A field the config no longer declares, or a record that is gone, runs
 * nothing; a record whose sources a later write emptied keeps no status (an
 * empty field has none); a stored value whose fingerprint is not the
 * baseline's (a person edited it since) is `skipped`, before any provider
 * call. Otherwise the work
 * is built by the builder the SQLite path uses, so both engines send the
 * provider the same, whole text, and the current value is the baseline.
 */
export const resolveNotification = async (
  app: App,
  raw: string,
  readRow: (target: Parameters<typeof readRefinementRow>[1]) => Promise<RefinementRow | undefined>
): Promise<NotificationWork> => {
  const payload = parsePayload(raw)
  if (!payload || payload.record_id === undefined || payload.record_id === null) {
    return { _tag: 'none' }
  }
  const declared = declaredField(app, payload)
  if (declared === undefined) return { _tag: 'none' }
  const { field } = declared
  const recordId = String(payload.record_id)
  const row = await readRow({
    tableName: payload.table,
    recordId,
    fieldName: field.name,
    sourceFields: field.sourceFields,
  })
  if (row === undefined) return { _tag: 'none' }
  // Keyed by the table's name in the config, as every reader, the write's own
  // `pending` mark and the SQLite path key it; the notification names the
  // relation the trigger sits on (lower case, `<name>_base` behind a view).
  const key = { appId: app.name, tableName: declared.table.name, recordId, fieldName: field.name }
  if (areSourcesEmpty(field.sourceFields, row.sources)) return { _tag: 'emptied', key }
  if (row.fingerprint !== (fingerprintOfPayload(payload) ?? null)) return { _tag: 'skipped', key }
  return {
    _tag: 'refine',
    input: {
      ...key,
      kind: field.type,
      field,
      baselineValue: row.value,
      showSources: showSourcesOf(app, declared.table.name),
      refusesOutput: refusesComputedOutput(declared.table),
      readAtStart: {
        sources: row.sources,
        sourceValues: row.sourceValues,
        value: row.value,
        valueText: row.valueText,
      },
      ...requesterEntry(requesterOfPayload(payload)),
    },
  }
}

/**
 * What a notification's refinement runs over: the runtime's database, and the
 * server whose turn table it takes its turn in.
 */
interface HeldServices {
  readonly database: DatabaseService
  readonly state: ServerStateShape
  /** Whether the listener has stopped (the server is shutting down). */
  readonly hasStopped: () => boolean
}

/**
 * How a failed refinement is reported. Never the error itself: a driver's
 * message can quote the record's values.
 *
 * A failure once the listener has stopped is the server shutting down under a
 * refinement that was still running: its write lands on a connection being
 * closed. That is expected at every stop with work in flight, and the next
 * edit of the record refines it again, so it is a debug line that says so.
 * Every other failure stays an error.
 */
export const describeRefinementFailure = (
  failure: Pick<AiComputeStoreError, 'step' | 'cause'>,
  stopped: boolean
): { readonly level: 'debug' | 'error'; readonly message: string } => {
  const code = driverErrorCodeOf(failure) ?? 'none'
  return stopped
    ? {
        level: 'debug',
        message: `[ai-compute] refinement left unfinished at ${failure.step}, database code ${code}: the server stopped while it ran`,
      }
    : {
        level: 'error',
        message: `[ai-compute] refinement program failed at ${failure.step}, database code ${code}`,
      }
}

const handlePayload = async (
  refine: AiComputeRefine,
  { database, state, hasStopped }: HeldServices,
  app: App,
  raw: string
): Promise<void> => {
  const work = await resolveNotification(app, raw, (target) => readRefinementRow(database, target))
  if (work._tag === 'none') return
  const program: Effect.Effect<
    unknown,
    AiComputeStoreError,
    AiService | AiComputeStatusRepository | RefinementPacing
  > =
    work._tag === 'refine'
      ? refine(work.input)
      : Effect.flatMap(AiComputeStatusRepository, (store) =>
          work._tag === 'emptied'
            ? store.deleteStatus(work.key)
            : store.upsertStatus(work.key, 'skipped')
        )
  const result = await Effect.runPromise(
    program.pipe(
      Effect.provide(
        Layer.mergeAll(
          AiLive,
          Layer.provide(
            Layer.mergeAll(AiComputeStatusRepositoryLive, RefinementPacingLive),
            Layer.mergeAll(Layer.succeed(Database, database), Layer.succeed(ServerState, state))
          )
        )
      ),
      Effect.result
    )
  )
  if (result._tag === 'Failure') {
    const report = describeRefinementFailure(result.failure, hasStopped())
    if (report.level === 'debug') logDebug(report.message)
    else logError(report.message)
  }
}

/** The writer the trigger read from the write's transaction; none for a write no person made. */
const requesterEntry = (requesterId: string | undefined): { readonly requesterId?: string } =>
  requesterId === undefined ? {} : { requesterId }

const parsePayload = (raw: string): AiComputePayload | undefined =>
  parseJsonText(raw) as AiComputePayload | undefined
