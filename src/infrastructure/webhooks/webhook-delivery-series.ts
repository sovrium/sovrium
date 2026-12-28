/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One webhook delivery's series of attempts, once its row is claimed: attempt it,
 * settle it `delivered` or `dead` with one row in the delivery log, or wait for the
 * next retry, here or parked. `record-webhook-dispatcher-live.ts` says which
 * deliveries run, how many at once, and what a retry waits for.
 *
 * The row of a delivery deleted meanwhile, by the erasure of a person it was about,
 * ends its series: it is not attempted again, and no log is written.
 */

import { Data, Duration, Effect, Ref, Schedule } from 'effect'
import {
  computeRetryDelay,
  resolveRetryPolicy,
  WEBHOOK_RETRY_STRATEGY,
} from '@/domain/models/app/tables/webhooks'
import { readSovriumDevRetryDelay } from '@/domain/models/process-env/dev-retry-delay'
import { logInfo } from '@/infrastructure/logging/logger'
import {
  attemptDelivery,
  envLookupFor,
  type DeliveryOutcomeFields,
  type LogDeliveryInput,
  type TableWebhookPayload,
} from './table-webhook-dispatch'
import { settleAndLogDelivery } from './webhook-delivery-settlement'
import {
  extendLease,
  parkDelivery,
  settleDelivery,
  type AttemptRecord,
  type OutboxDatabase,
  type OutboxRow,
} from './webhook-outbox-leases'
import type { App } from '@/domain/models/app'
import type { Webhook } from '@/domain/models/app/tables/webhooks'

/** A retry due within this many milliseconds is slept in-process; a later one is parked. */
const IN_PROCESS_RETRY_MS = 10_000

/** How long a claim holds a delivery before another process may take it. */
export const LEASE_MS = 30_000

/** A delivery-engine step that failed: an outbox query, or a series that threw. */
export class WebhookOutboxError extends Data.TaggedError('WebhookOutboxError')<{
  readonly cause: unknown
}> {}

/** How one series ended. */
export type SeriesOutcome = 'delivered' | 'retrying' | 'dead'

/** The webhook a delivery is owed to, as the config declares it now. */
const currentWebhook = (app: App, row: OutboxRow): Webhook | undefined => {
  const webhook = app.tables
    ?.find((table) => table.name === row.tableName)
    ?.webhooks?.find((candidate) => candidate.name === row.webhookName)
  return webhook === undefined || webhook.enabled === false ? undefined : webhook
}

/** A step of the engine's own: an outbox query, the delivery log, one attempt over the wire. */
export const outboxStep = <A>(step: () => Promise<A>): Effect.Effect<A, WebhookOutboxError> =>
  Effect.tryPromise({ try: step, catch: (cause) => new WebhookOutboxError({ cause }) })

/** An attempt that failed with a retry due soon enough to wait for in-process. */
class RetryAfter extends Data.TaggedError('RetryAfter')<{ readonly delayMs: number }> {}

/**
 * The wait between two in-process attempts: the delay the failed attempt
 * computed, and nothing else. How many attempts a
 * series makes is the attempt's own decision (it settles `dead` when the
 * policy is spent), so the schedule itself never stops.
 */
const everyAttempt: Schedule.Schedule<number, RetryAfter | WebhookOutboxError> = Schedule.forever

const afterComputedDelay = Schedule.addDelay(everyAttempt, ({ input }) =>
  Effect.succeed(Duration.millis(input._tag === 'RetryAfter' ? input.delayMs : 0))
)

/** What one attempt of a claimed delivery runs over. */
interface AttemptInput {
  readonly database: OutboxDatabase
  readonly app: App
  readonly row: OutboxRow
  readonly webhook: Webhook
  readonly attempts: Ref.Ref<number>
  readonly requestedAt: string
}

/** What an attempt came to, with how many the series has made. */
type Attempted = AttemptInput & {
  readonly made: number
  readonly outcome: DeliveryOutcomeFields
}

/** How a step ends: what the series came to, or `undefined` once its row is gone. */
type SeriesStep<E = WebhookOutboxError> = Effect.Effect<SeriesOutcome | undefined, E>

const recordOf = ({ made, outcome }: Attempted): AttemptRecord => ({
  attemptCount: made,
  httpStatus: outcome.httpStatus,
  error: outcome.error,
})

/** The one delivery-log line of a settled series. */
const logLineOf = ({ webhook, row, outcome, made, requestedAt }: Attempted): LogDeliveryInput => ({
  webhookName: webhook.name,
  tableName: row.tableName,
  event: `record.${row.event}`,
  url: webhook.url,
  payload: row.payload as TableWebhookPayload,
  requestedAt,
  completedAt: new Date().toISOString(),
  attemptCount: made,
  // `retry_strategy` names the one backoff there is, only when retries are enabled.
  retryStrategy:
    resolveRetryPolicy(webhook.retry).maxAttempts > 0 ? WEBHOOK_RETRY_STRATEGY : undefined,
  deliveryId: row.id,
  ...outcome,
})

/** End a series, while its row is there. */
const settle = (attempted: Attempted, status: 'delivered' | 'dead'): SeriesStep =>
  Effect.gen(function* () {
    const { database, row, webhook, made } = attempted
    const isSettled = yield* outboxStep(() =>
      settleAndLogDelivery(database, {
        id: row.id,
        status,
        attempt: recordOf(attempted),
        log: logLineOf(attempted),
      })
    )
    if (!isSettled) return undefined
    if (status === 'dead') {
      logInfo(
        `[webhooks] delivery ${row.id} to '${webhook.name}' is dead after ${String(made)} attempts`
      )
    }
    return status
  })

/** Wait for the next attempt: here when it is due soon (`RetryAfter`), parked otherwise. */
const retryLater = (attempted: Attempted): SeriesStep<RetryAfter | WebhookOutboxError> =>
  Effect.gen(function* () {
    const { database, row, made, outcome } = attempted
    // The retry index is the number of retries made so far, plus this one. A
    // busy receiver's `Retry-After` replaces the jittered curve, at most an hour;
    // `SOVRIUM_DEV_RETRY_DELAY=max` makes every jittered wait its whole bound.
    const delay = computeRetryDelay({
      retryNumber: made,
      httpStatus: outcome.httpStatus,
      retryAfter: outcome.retryAfter,
      now: Date.now(),
      mode: readSovriumDevRetryDelay(process.env),
      random: Math.random,
    })
    if (delay > IN_PROCESS_RETRY_MS) {
      const isParked = yield* outboxStep(() =>
        parkDelivery(database, row.id, Date.now() + delay, recordOf(attempted))
      )
      return isParked ? 'retrying' : undefined
    }
    const isHeld = yield* outboxStep(() =>
      extendLease(database, row.id, Date.now() + delay + LEASE_MS)
    )
    return isHeld ? yield* new RetryAfter({ delayMs: delay }) : undefined
  })

/** One attempt of a claimed delivery, from the attempt count `attempts` holds. */
const attemptOnce = (input: AttemptInput): SeriesStep<RetryAfter | WebhookOutboxError> =>
  Effect.gen(function* () {
    const { database, app, row, webhook } = input
    // The claim has just read the row; a retry waited since, so it asks for it again.
    const isRetry = (yield* Ref.get(input.attempts)) > row.attemptCount
    const isOwed =
      !isRetry || (yield* outboxStep(() => extendLease(database, row.id, Date.now() + LEASE_MS)))
    if (!isOwed) return undefined
    const outcome = yield* outboxStep(() =>
      attemptDelivery(webhook, row.payload as TableWebhookPayload, envLookupFor(app.env), row.id)
    )
    const made = yield* Ref.updateAndGet(input.attempts, (before) => before + 1)
    const attempted = { ...input, made, outcome }
    if (outcome.status === 'success') return yield* settle(attempted, 'delivered')
    return made >= 1 + resolveRetryPolicy(webhook.retry).maxAttempts
      ? yield* settle(attempted, 'dead')
      : yield* retryLater(attempted)
  })

/** Attempt a claimed delivery until it settles or parks, or its row is gone (`undefined`). */
export const runSeries = (
  database: OutboxDatabase,
  app: App,
  row: OutboxRow
): SeriesStep<RetryAfter | WebhookOutboxError> =>
  Effect.gen(function* () {
    const webhook = currentWebhook(app, row)
    if (webhook === undefined) {
      const isSettled = yield* outboxStep(() =>
        settleDelivery(database, row.id, 'dead', {
          attemptCount: row.attemptCount,
          httpStatus: undefined,
          error: 'The webhook is no longer declared, or is disabled',
        })
      )
      return isSettled ? 'dead' : undefined
    }
    const attempts = yield* Ref.make(row.attemptCount)
    const requestedAt = new Date().toISOString()
    // Only a `RetryAfter` is waited out and attempted again; an engine fault
    // ends the series here, and the row keeps its lease until it expires.
    return yield* attemptOnce({ database, app, row, webhook, attempts, requestedAt }).pipe(
      Effect.retry({
        schedule: afterComputedDelay,
        while: (error) => error._tag === 'RetryAfter',
      })
    )
  })
