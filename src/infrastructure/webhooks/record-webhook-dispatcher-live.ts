/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The live record-webhook dispatcher: the outbox scope a write's repositories
 * record into, and the delivery engine that empties the outbox.
 *
 * One delivery is a SERIES of attempts under one id (`webhook-delivery-series.ts`):
 *
 *  - wait for the webhook's in-flight bound, THEN claim the row (a lease, a
 *    compare-and-set — see `webhook-outbox-queries.ts`): a row is never held
 *    while it waits its turn, so its lease cannot run out before its first
 *    attempt and let a second claimant deliver it at the same time;
 *  - attempt it against the webhook as the CURRENT config declares it: a
 *    webhook renamed, removed or disabled since the write ends the row `dead`;
 *  - a 2xx settles it `delivered`; after `1 + retry.maxAttempts` failed
 *    attempts it is `dead`. Either way one row lands in the delivery log;
 *  - otherwise the next retry waits a random share of its bound (1 s, 2 s,
 *    4 s … 60 s), or the `Retry-After` a busy receiver named, at most an hour.
 *    A retry due within `IN_PROCESS_RETRY_MS` is waited for here, holding
 *    the lease — an `Effect.retry` on a schedule, so a stopping server
 *    interrupts the wait instead of sitting it out; a later one is PARKED —
 *    `next_attempt_at` set, the lease released — and the sweep
 *    ({@link sweepDueDeliveries}) attempts it when it falls due.
 *
 * At most {@link IN_FLIGHT_PER_WEBHOOK} attempts of one webhook run at a time
 * on this server, a write's own and the sweep's alike, and at most
 * `QUEUED_PER_WEBHOOK` of its deliveries wait here at once
 * (`webhook-delivery-queue.ts`): past that bound a delivery stays pending and
 * due, and is read back as the webhook's series end. A write's deliveries
 * always run in the background, the write answering once it committed (or,
 * when it asked to wait, once they settled or a bounded wait ran out). A
 * background delivery is a tracked background run, so a stopping server waits for it or
 * interrupts it; an interrupted one keeps its lease until it expires and is
 * then due again — delivery survives a crash or a restart, at least once.
 */

import { Effect, Fiber, Layer, Semaphore } from 'effect'
import {
  RecordWebhookDispatcher,
  type OutboxSweepReport,
} from '@/application/ports/services/record-webhook-dispatcher'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { trackBackgroundRun } from '@/infrastructure/automations/background-runs'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { logError } from '@/infrastructure/logging/logger'
import { ServerState, type ServerStateShape } from '@/infrastructure/server/server-state'
import { DELIVERY_TIMEOUT_MS } from './table-webhook-dispatch'
import { runAdmitted, type Refill } from './webhook-delivery-queue'
import {
  LEASE_MS,
  outboxStep,
  runSeries,
  WebhookOutboxError,
  type SeriesOutcome,
} from './webhook-delivery-series'
import { listDueDeliveries, listDueDeliveriesOf } from './webhook-outbox-due-queries'
import { enqueue } from './webhook-outbox-enqueue'
import {
  claimDelivery,
  listClaimableDeliveries,
  type OutboxCandidate,
  type OutboxDatabase,
} from './webhook-outbox-leases'
import { purgeSettled } from './webhook-outbox-retention'
import type { App } from '@/domain/models/app'

/** Attempts of one webhook in flight at once on this server. */
const IN_FLIGHT_PER_WEBHOOK = 4

/** Deliveries one sweep claims at most. */
const SWEEP_BATCH = 100

/** Deliveries of one webhook one sweep claims at most, so a backlog leaves room for the others. */
const SWEEP_SHARE_PER_WEBHOOK = 25

/** What the engine runs over: the outbox's database, and the server whose bounds it keeps. */
interface Engine {
  readonly database: OutboxDatabase
  readonly state: ServerStateShape
}

/** Server-wide: one bound per webhook, whichever write or sweep attempts it. */
const permitFor = (state: ServerStateShape, row: OutboxCandidate): Semaphore.Semaphore =>
  state.webhookPermits.getOrInsertComputed(`${row.tableName}\u0000${row.webhookName}`, () =>
    Semaphore.makeUnsafe(IN_FLIGHT_PER_WEBHOOK)
  )

/**
 * One series, bounded per webhook, its failure logged and absorbed. The row is
 * claimed only once the bound admits it; a row another claimant took, or that
 * settled or parked meanwhile, is left alone (`undefined`), as is one deleted since.
 */
const seriesEffect = (
  { database, state }: Engine,
  app: App,
  candidate: OutboxCandidate
): Effect.Effect<SeriesOutcome | undefined> =>
  outboxStep(() => claimDelivery(database, candidate.id, LEASE_MS)).pipe(
    Effect.flatMap((row) => (row === undefined ? Effect.undefined : runSeries(database, app, row))),
    permitFor(state, candidate).withPermit,
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[webhooks] a delivery attempt failed to run', cause, {
          deliveryId: candidate.id,
        })
      )
    ),
    // effect-swallow: logged above; the row keeps its lease until it expires, then the sweep attempts it again.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * Refill a backlogged webhook's queue from the outbox, in a tracked background
 * fiber of its own: a write that waits for its deliveries never waits for one.
 */
const refillFrom = (database: OutboxDatabase): Refill<OutboxCandidate> => ({
  read: (webhook, limit, excludeIds) =>
    outboxStep(() => listDueDeliveriesOf(database, webhook, limit, excludeIds)),
  fork: (refill) =>
    Effect.asVoid(Effect.forkDetach(trackBackgroundRun('webhook-delivery', refill))),
})

/**
 * Attempt the candidates the queue bound admits, each one's series at once
 * (bounded per webhook in flight); the rest stay pending and due, and their
 * webhook refills from the outbox as its series end. The sweep marks a
 * webhook whose full share it listed, as more of its deliveries are due.
 */
const attemptRows = (
  engine: Engine,
  app: App,
  candidates: readonly OutboxCandidate[],
  source: 'write' | 'sweep'
): Effect.Effect<readonly { readonly id: string; readonly outcome: SeriesOutcome | undefined }[]> =>
  Effect.map(
    // At most `QUEUED_PER_WEBHOOK` deliveries of one webhook queued on this server.
    runAdmitted(
      engine.state.webhookQueue,
      candidates,
      (candidate) => seriesEffect(engine, app, candidate),
      {
        refill: refillFrom(engine.database),
        markAtListed: source === 'sweep' ? SWEEP_SHARE_PER_WEBHOOK : undefined,
      }
    ),
    (results) => results.map(({ candidate, result }) => ({ id: candidate.id, outcome: result }))
  )

/** Attempt the rows a write recorded, each claimed when its turn comes. */
const deliverRecorded = (
  engine: Engine,
  app: App,
  deliveryIds: readonly string[]
): Effect.Effect<void> =>
  Effect.tryPromise({
    try: () => listClaimableDeliveries(engine.database, deliveryIds),
    catch: (cause) => new WebhookOutboxError({ cause }),
  }).pipe(
    Effect.flatMap((rows) => attemptRows(engine, app, rows, 'write')),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[webhooks] could not read the deliveries of a write', cause))
    ),
    // effect-swallow: logged above; the rows stay pending and due, so the minute sweep delivers them.
    Effect.ignoreCause,
    Effect.withSpan('webhooks.deliver-recorded', { attributes: { count: deliveryIds.length } })
  )

const reportOf = (
  results: readonly { readonly id: string; readonly outcome: SeriesOutcome | undefined }[]
): OutboxSweepReport => {
  const idsWith = (outcome: SeriesOutcome) =>
    results.filter((result) => result.outcome === outcome).map((result) => result.id)
  return { delivered: idsWith('delivered'), retrying: idsWith('retrying'), dead: idsWith('dead') }
}

/**
 * Attempt the due deliveries, at most {@link SWEEP_BATCH} of them and
 * {@link SWEEP_SHARE_PER_WEBHOOK} of any one webhook.
 */
const sweepDueDeliveries = (
  engine: Engine,
  app: App,
  options?: { readonly retention?: 'every-call' | 'hourly' }
): Effect.Effect<OutboxSweepReport> =>
  Effect.gen(function* () {
    const { database, state } = engine
    yield* purgeSettled(database, options?.retention ?? 'every-call', state.webhookRetention)
    const rows = yield* Effect.tryPromise({
      try: () => listDueDeliveries(database, SWEEP_BATCH, SWEEP_SHARE_PER_WEBHOOK),
      catch: (cause) => new WebhookOutboxError({ cause }),
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[webhooks] could not read the due deliveries', cause))
      ),
      // effect-swallow: logged above; the next sweep reads them again.
      Effect.orElseSucceed((): readonly OutboxCandidate[] => [])
    )
    return reportOf(yield* attemptRows(engine, app, rows, 'sweep'))
  }).pipe(Effect.withSpan('webhooks.sweep-due-deliveries'))

/**
 * Attempt a write's deliveries in a tracked background fiber. `await` then
 * waits for them, at most {@link DELIVERY_TIMEOUT_MS}: past it the write
 * answers and the deliveries go on, a receiver that is down never holding a
 * write's answer longer than one attempt's timeout.
 */
const deliverInBackground = (
  engine: Engine,
  app: App,
  deliveryIds: readonly string[],
  mode: 'await' | 'background'
): Effect.Effect<void> =>
  Effect.forkDetach(
    trackBackgroundRun('webhook-delivery', deliverRecorded(engine, app, deliveryIds))
  ).pipe(
    Effect.flatMap((fiber) =>
      mode === 'await'
        ? Effect.asVoid(Fiber.await(fiber).pipe(Effect.timeoutOption(DELIVERY_TIMEOUT_MS)))
        : Effect.void
    )
  )

/**
 * The live dispatcher, over the `Database` service its outbox reads and the
 * server's own state (`ServerState`) its bounds and clocks live in. Part of
 * `TableLive`.
 */
export const RecordWebhookDispatcherLive = Layer.effect(
  RecordWebhookDispatcher,
  Effect.gen(function* () {
    const database = yield* Database
    const state = yield* ServerState
    const engineOf = (app: App): Engine => ({
      database: { ...database, servesOrganizations: servesOrganizations(app) },
      state,
    })
    return RecordWebhookDispatcher.of({
      enqueue,
      deliver: ({ app, deliveryIds, mode }) =>
        deliverInBackground(engineOf(app), app, deliveryIds, mode),
      deliverDue: (app, options) => sweepDueDeliveries(engineOf(app), app, options),
    })
  })
)
