/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The caller gate every record action runs before it writes.
 *
 * A run a person started by hand writes as that person: each write it is about
 * to make is checked against the table's grants, row-level rules and field
 * write audiences for them (`authorizeCallerWrites`, one caller identity per
 * table the batch writes to), BEFORE any row is touched,
 * so a refused step writes nothing. A run nobody started passes straight
 * through and keeps writing as the system.
 *
 * The refusal is the records API's own `Resource not found` — the step fails,
 * and the run log records it, without disclosing whether the row exists.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { refuseUnreadableLinkTargets } from '@/application/use-cases/tables/link-target-check'
import { callerReadScope } from '@/application/use-cases/tables/permissions/caller-read-authority'
import {
  authorizeCallerWrites,
  type CallerWriteRequest,
} from '@/application/use-cases/tables/permissions/caller-write-authority'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { toGrantingRole } from '@/domain/models/app/auth/roles/granting-role-service'
import { readonlyFieldWriteMessage } from '@/domain/models/app/tables/computed-field-write-validation'
import { withoutEngineDateValues } from '@/domain/models/app/tables/engine-date-name-service'
import {
  ENGINE_WRITE_COLUMNS,
  engineKeptWriteName,
  namesEngineColumn,
  type EngineWrite,
} from '@/domain/models/app/tables/field-name-write-validation'
import { logError } from '@/infrastructure/logging/logger'
import { buildGuestSession, buildSyntheticSession } from '../../build-guest-session'
import { admittedReadScope, heldToReaderMasks, type RunReadScope } from '../run-read-admission'
import { recordEventLoopRefusal } from './events'
import { engineNameWriterOf, starterSessionOf } from './run-starter'
import type { ActionOutcome, ActionRunContext, AutomationContext } from '../shared'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { App } from '@/domain/models/app'
import type { RowGrants } from '@/domain/models/app/tables/row-read-admission-service'

/** The error a refused step reports — the records API's own answer. */
export const CALLER_REFUSAL = 'Resource not found'

/**
 * A step's answer to an account that does not exist: in a run someone started
 * by hand, the records API's `Resource not found`; otherwise the step's `named`
 * message.
 */
export const unknownAccountOutcome = (
  automation: AutomationContext | undefined,
  named: string
): ActionOutcome => ({
  status: 'failure',
  error: automation?.startedByHand === true ? CALLER_REFUSAL : named,
})

export type GateRequirements =
  AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary

/**
 * The account a record write is attributed to by default: the caller of a run
 * started by hand (their `created_by` / `updated_by` / `deleted_by`, the rule that a manual run writes as the person who started it),
 * the durable system actor for any other run — and for a visitor's run, which
 * names nobody. A hand-started run that lost its caller never reaches a write —
 * {@link callerMayWrite} refuses it first.
 */
export const writerActorOf = (automation: AutomationContext): string =>
  automation.startedByHand === true && automation.userId !== undefined
    ? automation.userId
    : SYSTEM_USER_ID

/**
 * Whether every write in `requests` is allowed for the run's caller. Always
 * `true` for a run nobody started by hand, and always `false` for a
 * hand-started run that no longer names its caller. A visitor's run (the guest
 * sentinel) is judged as the records API judges a visitor who is not signed in.
 */
export const callerMayWrite = (
  app: App,
  automation: AutomationContext,
  requests: readonly CallerWriteRequest[]
): Effect.Effect<boolean, never, GateRequirements> => {
  if (automation.startedByHand !== true) return Effect.succeed(true)
  const session = starterSessionOf(automation)
  if (session === undefined) return Effect.succeed(false)
  // One identity per table the batch writes to, never one per row.
  const byTable = Map.groupBy(
    requests.map((request) => withoutEngineDatesOf(app, request)),
    (request) => request.tableName
  )
  return Effect.forEach([...byTable], ([tableName, onTable]) =>
    authorizeCallerWrites(app, session, tableName, onTable)
  ).pipe(
    Effect.map((verdicts) => verdicts.every((onTable) => onTable.every(Boolean))),
    Effect.withSpan('automations.caller-may-write')
  )
}

/** `request` without the values {@link withoutEngineDateValues} leaves unwritten. */
const withoutEngineDatesOf = (app: App, request: CallerWriteRequest): CallerWriteRequest => {
  if (request.op === 'delete') return request
  return request.op === 'create'
    ? { ...request, fields: withoutEngineDateValues(app.tables, request.tableName, request.fields) }
    : { ...request, change: withoutEngineDateValues(app.tables, request.tableName, request.change) }
}

/** Where a record step writes, and the run it writes in. */
export interface RecordStepTarget {
  readonly app: App
  readonly automation: AutomationContext
  readonly tableName: string
}

/**
 * The readonly sentence a record step fails with when one of `payloads`, the
 * values it is about to write to `tableName`, names a column the engine keeps
 * that the table does not declare as a field its writer may read or write
 * (`engineKeptWriteName`, the records API's first rule), or `undefined`.
 * Judged in EVERY run, whoever started it: a step's keys may be filled by a
 * template from a webhook body or an earlier step's output, so a key in a run
 * nobody started is not always its author's. No record step needs these
 * columns: `record/delete` moves a row to the trash, and authorship is stamped.
 *
 * A declared created-at, updated-at or deleted-at field is refused too,
 * whatever its name: the engine stamps those dates. A field named after one of
 * those dates under another type is not judged: its value is not written.
 *
 * Who writes matters only for a field the table declares under such a name or
 * of such a type, so the starter of a run is read then, and only then.
 */
export const engineKeptPayloadRefusal = (
  { app, automation, tableName }: RecordStepTarget,
  payloads: ReadonlyArray<Readonly<Record<string, unknown>>>,
  write: EngineWrite
): Effect.Effect<string | undefined, never, GateRequirements> =>
  Effect.gen(function* () {
    const sent = payloads.map((payload) => withoutEngineDateValues(app.tables, tableName, payload))
    const bySystem = engineKeptWriteName({ app, tableName, writer: 'system' }, sent, write)
    // A declared date field outside the engine's names, refused to the system,
    // may be one the starter may not use: she is judged herself then too.
    const judgeStarter =
      bySystem === undefined
        ? namesEngineColumn(sent)
        : !ENGINE_WRITE_COLUMNS.has(bySystem.toLowerCase())
    const writer = judgeStarter ? yield* engineNameWriterOf(app, automation, tableName) : 'system'
    const attempted =
      writer === 'system' ? bySystem : engineKeptWriteName({ app, tableName, writer }, sent, write)
    return attempted === undefined ? undefined : readonlyFieldWriteMessage(attempted)
  }).pipe(Effect.withSpan('automations.engine-kept-payload-refusal'))

/** The values a create or update request writes. */
const valuesOf = (
  request: Exclude<CallerWriteRequest, { readonly op: 'delete' }>
): Readonly<Record<string, unknown>> => (request.op === 'create' ? request.fields : request.change)

/**
 * {@link engineKeptPayloadRefusal} over a step's write requests: the first
 * create or update naming a column the engine keeps. A delete writes no value.
 */
export const engineKeptRefusal = (
  app: App,
  automation: AutomationContext,
  requests: readonly CallerWriteRequest[]
): Effect.Effect<string | undefined, never, GateRequirements> =>
  Effect.forEach(
    requests.flatMap((request) =>
      // A delete writes no value.
      request.op === 'delete'
        ? []
        : [{ tableName: request.tableName, write: request.op, fields: valuesOf(request) }]
    ),
    ({ tableName, write, fields }) =>
      engineKeptPayloadRefusal({ app, automation, tableName }, [fields], write)
  ).pipe(
    Effect.map((refusals) => refusals.find((refusal) => refusal !== undefined)),
    Effect.withSpan('automations.engine-kept-refusal')
  )

/**
 * The error a step reports when one of `requests` names a column the engine
 * keeps ({@link engineKeptRefusal}) or is refused to the run's caller
 * ({@link callerMayWrite}), or `undefined` when every write may go ahead.
 */
export const callerWriteError = (
  app: App,
  automation: AutomationContext,
  requests: readonly CallerWriteRequest[]
): Effect.Effect<string | undefined, never, GateRequirements> => {
  return Effect.gen(function* () {
    const engineKept = yield* engineKeptRefusal(app, automation, requests)
    if (engineKept !== undefined) return engineKept
    return (yield* callerMayWrite(app, automation, requests)) ? undefined : CALLER_REFUSAL
  }).pipe(Effect.withSpan('automations.caller-write-error'))
}

/**
 * The failed outcome for a refused step, or `undefined` when the caller may
 * perform every write in `requests`. A `'batch'` write is refused outright to
 * a visitor's run: the records API gives a visitor who is not signed in no
 * batch write.
 */
export const callerRefusal = (
  app: App,
  automation: AutomationContext,
  requests: readonly CallerWriteRequest[],
  shape: 'single' | 'batch' = 'single'
): Effect.Effect<
  { readonly status: 'failure'; readonly error: string } | undefined,
  never,
  GateRequirements
> =>
  Effect.gen(function* () {
    const engineKept = yield* engineKeptRefusal(app, automation, requests)
    if (engineKept !== undefined) return { status: 'failure', error: engineKept } as const
    const visitorBatch = shape === 'batch' && automation.startedAsGuest === true
    if (visitorBatch || !(yield* callerMayWrite(app, automation, requests))) {
      return { status: 'failure', error: CALLER_REFUSAL } as const
    }
    const linkRefusal = yield* callerLinkRefusal(app, automation, requests)
    return linkRefusal === undefined
      ? undefined
      : ({ status: 'failure', error: linkRefusal } as const)
  }).pipe(Effect.withSpan('automations.caller-refusal'))

/**
 * The error a hand-started run's CREATE reports when a relationship value names
 * a row its starter may not read — the very error a row that does not exist
 * gets — or `undefined` when every link may be written. An update is judged by
 * the update program itself, which the run hands its starter to. A run nobody
 * started links as the system and is not judged.
 */
const callerLinkRefusal = (
  app: App,
  automation: AutomationContext,
  requests: readonly CallerWriteRequest[]
): Effect.Effect<string | undefined, never, GateRequirements> =>
  Effect.gen(function* () {
    const reader = yield* runLinkReader(app, automation)
    if (reader === undefined) return undefined
    const byTable = requests.flatMap((request) => (request.op === 'create' ? [request] : []))
    const verdicts = yield* Effect.forEach(byTable, (request) =>
      refuseUnreadableLinkTargets({
        app,
        session: reader.session,
        tableName: request.tableName,
        writes: [{ fields: request.fields }],
        reader,
      }).pipe(
        Effect.as(undefined),
        Effect.catchTag('ForeignKeyViolationError', (refused) => Effect.succeed(refused.message)),
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[automations] link targets not judged', cause))
        ),
        // effect-swallow: a check that could not read fails closed — the step is
        // refused with the records API's answer rather than written unjudged.
        Effect.orElseSucceed(() => CALLER_REFUSAL)
      )
    )
    return verdicts.find((verdict) => verdict !== undefined)
  }).pipe(Effect.withSpan('automations.caller-link-refusal'))

/** One update request per targeted row, all carrying the same change. */
export const updatesOf = (
  tableName: string,
  recordIds: readonly string[],
  change: Readonly<Record<string, unknown>>
): readonly CallerWriteRequest[] =>
  recordIds.map((recordId) => ({ op: 'update', tableName, recordId, change }))

/** One delete request per targeted row. */
export const deletesOf = (
  tableName: string,
  recordIds: readonly string[]
): readonly CallerWriteRequest[] =>
  recordIds.map((recordId) => ({ op: 'delete', tableName, recordId }))

/**
 * The refusal a record step meets before it writes: the record-event loop guard
 * first (a step may not re-enter the write that started its run), then the
 * caller gate. `undefined` when the step may go ahead.
 */
export const writeRefusal = (input: {
  readonly app: App
  readonly automation: AutomationContext
  readonly runContext: ActionRunContext | undefined
  readonly tableName: string
  readonly event: 'create' | 'update' | 'delete'
  readonly requests: readonly CallerWriteRequest[]
}): Effect.Effect<ActionOutcome | undefined, never, GateRequirements> => {
  const loop = recordEventLoopRefusal(input.runContext, input.tableName, input.event)
  const refusal: Effect.Effect<ActionOutcome | undefined, never, GateRequirements> =
    loop !== undefined
      ? Effect.succeed(loop)
      : callerRefusal(input.app, input.automation, input.requests)
  return refusal.pipe(Effect.withSpan('automations.write-refusal'))
}

/**
 * How a record step reads: a run nobody started reads as the system (every row,
 * every column); a hand-started run reads as its starter, under their scope —
 * or not at all when they may not read the table or no longer have an account
 * in good standing. The scope carries the records API's row admission: the
 * records a grant names, where her own role reads no field of a record, each
 * read with the fields of her role and of the roles granted on it (`grants`).
 */
export type RunReadAccess =
  | { readonly kind: 'system' }
  | { readonly kind: 'refused' }
  | { readonly kind: 'scoped'; readonly scope: RunReadScope; readonly grants: RowGrants }

/** The read access of the run's caller for `tableName`. */
export const runReadAccess = (
  app: App,
  automation: AutomationContext,
  tableName: string
): Effect.Effect<RunReadAccess, never, GateRequirements> => {
  if (automation.startedByHand !== true) return Effect.succeed({ kind: 'system' } as const)
  const session = starterSessionOf(automation)
  if (session === undefined) return Effect.succeed({ kind: 'refused' } as const)
  return Effect.gen(function* () {
    const scope = yield* callerReadScope(app, session, tableName)
    if (scope === undefined) return { kind: 'refused' } as const
    const reader = yield* callerLinkReader(
      app,
      automation.startedAsGuest === true ? undefined : automation.userId
    )
    const admitted = yield* admittedReadScope({ app, tableName, scope, reader })
    if (admitted === undefined) return { kind: 'refused' } as const
    const held = heldToReaderMasks(admitted, { app, tableName, reader, automation })
    return { kind: 'scoped', ...held } as const
  }).pipe(
    Effect.withSpan('automations.run-read-access', { attributes: { 'table.name': tableName } })
  )
}

/**
 * Who a run's cleared many-to-many field is cleared for: the starter of a run
 * started by hand — so only the links they may read are removed, as a PATCH of
 * theirs would — and nobody for any other run, which clears every link.
 */
export const runLinkReader = (
  app: App,
  automation: AutomationContext
): Effect.Effect<LinkReader | undefined, never, AuthRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const { userId } = automation
    if (automation.startedByHand !== true) return undefined
    if (automation.startedAsGuest !== true && userId === undefined) return undefined
    // The run writes as the app: a link `selection` does not limit it.
    const starter = automation.startedAsGuest === true ? undefined : userId
    const caller = yield* callerLinkReader(app, starter)
    return { ...caller, writesAsApp: true as const }
  }).pipe(Effect.withSpan('automations.run-link-reader'))

/**
 * A caller as a {@link LinkReader}: the signed-in user `userId` with her role as `app`
 * judges it, and her groups; or a signed-out visitor when `userId` is `undefined`.
 */
export const callerLinkReader = (
  app: App,
  userId: string | undefined
): Effect.Effect<LinkReader, never, AuthRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    if (userId === undefined) {
      return { session: buildGuestSession(), role: SIGNED_OUT_VISITOR_ROLE, groups: [] }
    }
    const auth = yield* AuthRepository
    // effect-swallow: an unreadable role reads as no role at all, which grants nothing — it can only NARROW what is read.
    const role = yield* auth.getUserRole(userId).pipe(Effect.orElseSucceed(() => undefined))
    const groups = yield* getUserGroups(userId)
    return { session: buildSyntheticSession(userId), role: toGrantingRole(role, app), groups }
  }).pipe(Effect.withSpan('automations.caller-link-reader'))
