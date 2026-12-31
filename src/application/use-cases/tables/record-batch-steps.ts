/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The steps every bulk write binds the same way, whichever kind it is: the
 * scope it addresses, the depth refusal before any row is written, the outbox
 * around the write, the rules' scope, the record-event dispatch, the webhook
 * delivery and the one-line report. `record-batch-orchestration.ts` composes
 * them into each kind of bulk write; the order they run in is
 * `record-bulk-write-order.ts`'s.
 */

import { Effect } from 'effect'
import { afterCommit } from '@/application/ports/contracts/after-commit'
import {
  asRefinementRequester,
  refinementRequesterOf,
} from '@/application/ports/contracts/refinement-requester'
import {
  withRefinementMarks,
  type AcceptedOf,
  type IncomingOf,
} from '@/application/use-cases/ai/refinement-marks'
import { startRecordEventAutomationsInBackground } from '@/application/use-cases/automations/record-event-background'
import { startInTrackedBackground } from '@/application/use-cases/automations/tracked-background'
import { logInfo } from '@/infrastructure/logging/logger'
import { refuseRecordEventLoop } from './record-event-loop-gate'
import {
  deliverRecordWebhooks,
  withRecordWebhooks,
  type WebhookWriteKind,
} from './record-webhook-outbox'
import { judgedAsOneWrite } from './write-as-one'
import type { BulkWriteSummary, RowEvent } from './record-bulk-write-order'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  DeliveryMode,
  OutboxedWrite,
} from '@/application/ports/services/record-webhook-dispatcher'
import type { TriggerRequester } from '@/application/use-cases/automations/resolve-trigger-data'
import type { RecordEventCandidate } from '@/application/use-cases/automations/run/record-event-depth'
import type { App } from '@/domain/models/app'

/** The caller and the table one bulk write addresses, and how its events fire. */
export interface BatchScope {
  readonly session: Readonly<UserSession>
  readonly app: App
  readonly tableName: string
  /**
   * Whether the write fires the table's webhooks and record automations. Only
   * a CSV import into a table declaring `import: { fireEvents: false }` turns
   * it off; every other road fires.
   */
  readonly fireEvents?: boolean
  /** Whether the call waits for its webhook deliveries; a bulk write does not, by default. */
  readonly deliveryMode?: DeliveryMode
  /** Who made the write, as each row's `trigger.user`: absent for a write no person made. */
  readonly requester?: TriggerRequester
  readonly userGroups?: readonly string[]
}

/**
 * Start the record automations of every row event. The records API's own
 * dispatch runs them in a tracked background fiber — a 10 000-row import
 * answers as fast as a one-row one, and a stopping server waits for them or
 * records them as stopped — one event after another, each automation under
 * its own `concurrency`.
 */
const dispatchRowEvents = (events: readonly RowEvent[]) =>
  startRecordEventAutomationsInBackground(events)

/**
 * A bulk write a request the app sent to its own address made, refused WHOLE
 * before any row is written when one of its events would start a record
 * automation past the depth limit (`record-event-loop-gate.ts`). A write that
 * fires no events (an import declaring `fireEvents: false`) is never refused.
 */
const refusedPastDepth = <A, E, R>(
  scope: BatchScope,
  candidates: readonly RecordEventCandidate[],
  write: Effect.Effect<A, E, R>
) =>
  scope.fireEvents === false
    ? write
    : Effect.andThen(refuseRecordEventLoop(scope.app, scope.tableName, candidates), write)

/**
 * A bulk write behind its loop gate, its rules' judgement and its statements
 * one transaction when a rule reads a linked record.
 */
export const asBulkWrite = <A, E, R>(
  scope: BatchScope,
  candidates: readonly RecordEventCandidate[],
  write: Effect.Effect<A, E, R>
) =>
  refusedPastDepth(
    scope,
    candidates,
    judgedAsOneWrite(scope.app, scope.tableName, scope.session.userId)(write)
  ).pipe(Effect.withSpan('tables.as-bulk-write', { attributes: { tableName: scope.tableName } }))

/** One line per bulk write: what it wrote and what it queued. */
const reportFor = (scope: BatchScope) => (summary: BulkWriteSummary) =>
  summary.rows < 2
    ? Effect.void
    : Effect.sync(() =>
        logInfo(
          `[tables] bulk write into '${scope.tableName}': ${String(summary.rows)} rows, ${String(summary.deliveries)} webhook deliveries and ${String(summary.events)} record events queued`
        )
      )

/** The orchestration's bound steps, shared by every bulk write. */
export const boundSteps = <A, E, R>(
  scope: BatchScope,
  write: Effect.Effect<OutboxedWrite<A>, E, R>
) => ({
  write,
  dispatchRowEvents,
  deliverWebhooks: (deliveryIds: readonly string[]) =>
    deliverRecordWebhooks(scope.app, deliveryIds, scope.deliveryMode ?? 'background'),
  report: reportFor(scope),
})

/** A write run with no outbox scope: no delivery recorded, no row change handed back. */
const silently = <A, E, R>(write: Effect.Effect<A, E, R>) =>
  Effect.map(write, (value): OutboxedWrite<A> => ({ value, changes: [], deliveryIds: [] }))

/** The write, inside the outbox scope unless the road was made silent. */
export const outboxed =
  (
    scope: BatchScope,
    kind: WebhookWriteKind = 'write',
    incomingOf?: IncomingOf,
    acceptedOf?: AcceptedOf
  ) =>
  <A, E, R>(write: Effect.Effect<A, E, R>) =>
    scope.fireEvents === false
      ? silently(
          asRefinementRequester(refinementRequesterOf(scope.session.userId, scope.requester?.id))(
            write
          )
        )
      : asRefinementRequester(refinementRequesterOf(scope.session.userId, scope.requester?.id))(
          write
        ).pipe(
          // A write that hands an AI field a new first draft, or writes it, marks it (refinement-marks.ts).
          (marked) =>
            incomingOf === undefined
              ? marked
              : withRefinementMarks(scope.app, scope.tableName, incomingOf, acceptedOf)(marked),
          withRecordWebhooks(scope.app, scope.tableName, kind)
        )

/** The rules' scope for a bulk write: her role exempts; her role and groups bound what a refusal names. */
export const ruleScope = (scope: BatchScope) => ({
  ...{ session: scope.session, app: scope.app, tableName: scope.tableName },
  ...{ userRole: scope.requester?.role, userGroups: scope.userGroups },
})

/** What the bulk-write order reads of the scope: who wrote, which table, and whether events fire. */
export const bulkInput = (scope: BatchScope, kind: WebhookWriteKind = 'write') => ({
  app: scope.app,
  tableName: scope.tableName,
  userId: scope.session.userId,
  ...(scope.requester === undefined ? {} : { requester: scope.requester }),
  kind,
  fireEvents: scope.fireEvents !== false,
})

/**
 * A bulk write's AI refinement signal, started in the tracked background once
 * the write committed: at once outside a transaction, after the enclosing
 * unit's commit when the write joined one (a date cascade, colours set beside
 * it), and never when that unit rolls back.
 */
export const signalOnceCommitted = <A, E, R>(signal: Effect.Effect<A, E, R>) =>
  afterCommit(startInTrackedBackground('ai-compute', signal)).pipe(
    Effect.withSpan('tables.bulk-write-signal-once-committed')
  )
