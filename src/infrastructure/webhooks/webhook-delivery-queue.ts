/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bound on how many deliveries of one webhook wait in this process, and
 * the refill that keeps a burst moving past it.
 *
 * The in-flight permits bound how many attempts of a webhook RUN at once; this
 * bounds how many deliveries are QUEUED in front of them (waiting for a permit,
 * or being attempted), so a burst of writes against a slow receiver cannot
 * grow the server's memory without limit. A write's deliveries, the sweep's
 * and a refill's count against the same bound.
 *
 * Admission is one synchronous step: the free slots are counted and taken with
 * nothing in between, in the order the deliveries were recorded. A delivery
 * the process already holds takes no second slot. A delivery past the bound is
 * not taken into the process: its outbox row stays pending, due and unclaimed,
 * and its webhook is marked BACKLOGGED. A slot is given back when its series
 * ends, on every outcome: delivered, parked, dead, a defect or an interruption.
 *
 * While a webhook is backlogged, every series of it that ends, unless it was
 * interrupted (the server stopping), starts a REFILL:
 * one read at a time per webhook, of as many of its due and unclaimed
 * deliveries as it has free slots, oldest due first, admitted silently and run
 * like any other. A read that comes back short clears the mark, unless an
 * admission marked the webhook again while it read. So a burst
 * reaches its receiver at the pace the receiver answers, and the minute sweep
 * is only the safety net. Nothing is dropped and no write is refused.
 */

import { Cause, Effect, Exit } from 'effect'
import { logError, logWarning } from '@/infrastructure/logging/logger'

/** Deliveries of one webhook queued in this process at once, at most. */
export const QUEUED_PER_WEBHOOK = 100

/** Which webhook a delivery is owed to. */
export interface WebhookKey {
  readonly tableName: string
  readonly webhookName: string
}

/** The part of an outbox row the queue reads: its id, and which webhook it is owed to. */
export interface QueuedDelivery extends WebhookKey {
  readonly id: string
}

/** The deliveries of one webhook one admission left in the outbox. */
export interface LeftInOutbox extends WebhookKey {
  readonly count: number
}

/** One process's queue bound, keyed per webhook. */
export interface DeliveryQueue {
  /**
   * Take a slot for each delivery the bound admits, in order. A delivery
   * already held takes none and is not counted as left; a webhook any
   * delivery is left of is marked backlogged.
   */
  readonly admit: <C extends QueuedDelivery>(
    candidates: readonly C[]
  ) => { readonly admitted: readonly C[]; readonly left: readonly LeftInOutbox[] }
  /** Give back the delivery's slot. */
  readonly release: (delivery: QueuedDelivery) => void
  /** How many deliveries of the webhook are queued now. */
  readonly queuedOf: (webhook: WebhookKey) => number
  /** The ids of the webhook's deliveries this process holds now. */
  readonly heldIdsOf: (webhook: WebhookKey) => readonly string[]
  /** Mark the webhook backlogged: some of its deliveries are due in the outbox. */
  readonly markBacklogged: (webhook: WebhookKey) => void
  /** Which marking the webhook carries now; `undefined` when it is not backlogged. */
  readonly backlogMarkOf: (webhook: WebhookKey) => number | undefined
  /**
   * Clear the mark, unless the webhook was marked again since `mark` was read:
   * a read that started before a write left deliveries cannot see them.
   */
  readonly clearBacklogged: (webhook: WebhookKey, mark: number | undefined) => void
  readonly isBacklogged: (webhook: WebhookKey) => boolean
  /** Start the webhook's refill read; `false` when one is already running. */
  readonly startRefill: (webhook: WebhookKey) => boolean
  readonly endRefill: (webhook: WebhookKey) => void
}

const keyOf = (webhook: WebhookKey): string => `${webhook.tableName}\u0000${webhook.webhookName}`

/**
 * The two per-webhook flags: backlogged, and a refill read running. Each
 * marking is numbered, so a refill clears only the marking it read past.
 */
const makeFlags = () => {
  const backlogged = new Map<string, number>()
  const refilling = new Set<string>()
  const markings = { count: 0 }
  const markKey = (key: string) => {
    markings.count += 1
    backlogged.set(key, markings.count)
  }
  return {
    markKey,
    markBacklogged: (webhook: WebhookKey) => markKey(keyOf(webhook)),
    backlogMarkOf: (webhook: WebhookKey) => backlogged.get(keyOf(webhook)),
    clearBacklogged: (webhook: WebhookKey, mark: number | undefined) => {
      const key = keyOf(webhook)
      if (backlogged.get(key) === mark) backlogged.delete(key)
    },
    isBacklogged: (webhook: WebhookKey) => backlogged.has(keyOf(webhook)),
    startRefill: (webhook: WebhookKey) => {
      const key = keyOf(webhook)
      if (refilling.has(key)) return false
      refilling.add(key)
      return true
    },
    endRefill: (webhook: WebhookKey) => {
      refilling.delete(keyOf(webhook))
    },
  }
}

/** A queue bound of `bound` deliveries per webhook. */
export const makeDeliveryQueue = (bound: number): DeliveryQueue => {
  const held = new Map<string, Set<string>>()
  const { markKey, ...flags } = makeFlags()
  const heldOf = (webhook: WebhookKey): Set<string> => {
    const key = keyOf(webhook)
    const existing = held.get(key)
    if (existing !== undefined) return existing
    const created = new Set<string>()
    held.set(key, created)
    return created
  }
  return {
    ...flags,
    queuedOf: (webhook) => held.get(keyOf(webhook))?.size ?? 0,
    heldIdsOf: (webhook) => [...(held.get(keyOf(webhook)) ?? [])],
    admit: (candidates) => {
      const left = new Map<string, LeftInOutbox>()
      const admitted = candidates.filter((candidate) => {
        const ids = heldOf(candidate)
        if (ids.has(candidate.id)) return false
        if (ids.size < bound) {
          ids.add(candidate.id)
          return true
        }
        const key = keyOf(candidate)
        left.set(key, {
          tableName: candidate.tableName,
          webhookName: candidate.webhookName,
          count: (left.get(key)?.count ?? 0) + 1,
        })
        return false
      })
      left.forEach((_, key) => markKey(key))
      held.forEach((ids, key) => {
        if (ids.size === 0) held.delete(key)
      })
      return { admitted, left: [...left.values()] }
    },
    release: (delivery) => {
      const key = keyOf(delivery)
      const ids = held.get(key)
      ids?.delete(delivery.id)
      if (ids?.size === 0) held.delete(key)
    },
  }
}

/** The line a full queue logs, once per write or sweep and webhook. Names no payload and no URL. */
export const queueFullMessage = (left: LeftInOutbox, bound: number): string =>
  `[webhooks] delivery queue full for webhook "${left.webhookName}" on table "${left.tableName}": ${String(bound)} deliveries queued, ${String(left.count)} left in the outbox`

/** How a backlogged webhook's queue is refilled from the outbox. */
export interface Refill<C extends QueuedDelivery> {
  /** That webhook's due, unclaimed deliveries, oldest due first, at most `limit`, none of `excludeIds`. */
  readonly read: (
    webhook: WebhookKey,
    limit: number,
    excludeIds: readonly string[]
  ) => Effect.Effect<readonly C[], unknown>
  /** Run a refill in a fiber of its own, so nothing that waits for a write waits for it. */
  readonly fork: (refill: Effect.Effect<void>) => Effect.Effect<void>
}

/** What {@link runAdmitted} is told besides its candidates. */
export interface AdmitOptions<C extends QueuedDelivery> {
  readonly bound?: number
  readonly log?: (message: string) => void
  /** Where a failed refill read is logged, with its cause. */
  readonly logFailure?: (message: string, cause: unknown) => void
  /**
   * A webhook with at least this many candidates is marked backlogged: the
   * sweep passes its per-webhook share, as a full share means more are due.
   */
  readonly markAtListed?: number
  /** Refill a backlogged webhook as its series end; absent, nothing refills. */
  readonly refill?: Refill<C>
}

/** The slots one admission took, and which of them are still held. */
interface Admission<C extends QueuedDelivery> {
  readonly admitted: readonly C[]
  readonly held: boolean[]
}

const admissionOf = <C extends QueuedDelivery>(admitted: readonly C[]): Admission<C> => ({
  admitted,
  held: admitted.map(() => true),
})

/** Give back the slot of `admission.admitted[index]`, once. */
const giveBack = <C extends QueuedDelivery>(
  queue: DeliveryQueue,
  admission: Admission<C>,
  index: number
): void => {
  const candidate = admission.admitted[index]
  if (candidate === undefined || admission.held[index] !== true) return
  admission.held[index] = false
  queue.release(candidate)
}

/** Webhooks with at least `threshold` candidates listed. */
const webhooksListedAtLeast = (
  candidates: readonly QueuedDelivery[],
  threshold: number
): readonly WebhookKey[] => {
  const counts = new Map<string, { readonly webhook: WebhookKey; readonly count: number }>()
  candidates.forEach((candidate) => {
    const key = keyOf(candidate)
    counts.set(key, { webhook: candidate, count: (counts.get(key)?.count ?? 0) + 1 })
  })
  return [...counts.values()]
    .filter(({ count }) => count >= threshold)
    .map(({ webhook }) => webhook)
}

type Results<C, A> = readonly { readonly candidate: C; readonly result: A }[]

/**
 * Run the series of an admission at once, give each slot back when its series
 * ends, and start the webhook's refill then. Every slot not yet given back is
 * given back by the release, so a series interrupted before it even started
 * leaks none. `first` runs before the series, once the slots are taken.
 */
const runAdmission = <C extends QueuedDelivery, A>(
  queue: DeliveryQueue,
  take: { readonly acquire: Effect.Effect<Admission<C>>; readonly first?: Effect.Effect<void> },
  runOne: (candidate: C) => Effect.Effect<A>,
  options: AdmitOptions<C>
): Effect.Effect<Results<C, A>> =>
  Effect.acquireUseRelease(
    take.acquire,
    (admission) =>
      Effect.andThen(
        take.first ?? Effect.void,
        Effect.forEach(
          admission.admitted,
          (candidate, index) =>
            runOne(candidate).pipe(
              Effect.map((result) => ({ candidate, result })),
              // An interrupted series starts no refill: an interruption is the
              // server stopping, and a fiber forked from here would outlive its
              // drain. The mark stays, for the next series or the sweep.
              Effect.onExit((exit) =>
                Effect.suspend(() => {
                  giveBack(queue, admission, index)
                  return Exit.hasInterrupts(exit)
                    ? Effect.void
                    : refillAfter(queue, candidate, runOne, options)
                })
              )
            ),
          { concurrency: 'unbounded' }
        )
      ),
    (admission) =>
      Effect.sync(() => admission.admitted.forEach((_, index) => giveBack(queue, admission, index)))
  )

/** A refill read that failed: logged with its cause, and the mark kept. */
const readOrKeepMark = <C extends QueuedDelivery>(
  read: Effect.Effect<readonly C[], unknown>,
  webhook: WebhookKey,
  logFailure: ((message: string, cause: unknown) => void) | undefined
): Effect.Effect<readonly C[] | undefined> =>
  read.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        // An interrupted read is the server stopping, not a failure to report.
        if (Cause.hasInterruptsOnly(cause)) return
        const message = `[webhooks] could not read the due deliveries of webhook "${webhook.webhookName}" on table "${webhook.tableName}" to refill its queue`
        if (logFailure === undefined) logError(message, cause)
        else logFailure(message, cause)
      })
    ),
    // effect-swallow: logged above; the mark stays, so the next series to end, or the sweep, reads again.
    Effect.orElseSucceed((): readonly C[] | undefined => undefined)
  )

/**
 * Read the webhook's due deliveries into its free slots, one read at a time,
 * and run them. A short read clears the mark; a full one starts the next read
 * at once, for the slots freed while it ran. A failed one keeps the mark, and
 * the next series to end reads again. Never logs a full queue: a delivery a
 * concurrent write beat to the last slot stays in the outbox, the mark with it.
 */
const refillOnce = <C extends QueuedDelivery, A>(
  queue: DeliveryQueue,
  webhook: WebhookKey,
  runOne: (candidate: C) => Effect.Effect<A>,
  options: AdmitOptions<C> & { readonly refill: Refill<C> }
): Effect.Effect<void> => {
  const { refill } = options
  const bound = options.bound ?? QUEUED_PER_WEBHOOK
  const read = { full: false }
  // The slots are taken in the acquire; only the read inside it can be interrupted.
  const acquire = Effect.gen(function* () {
    if (!queue.startRefill(webhook)) return admissionOf<C>([])
    // A write that leaves deliveries while the read runs marks the webhook
    // again; a short read then clears nothing, since it may not see them.
    const mark = queue.backlogMarkOf(webhook)
    const limit = bound - queue.queuedOf(webhook)
    const rows =
      limit <= 0
        ? undefined
        : yield* Effect.interruptible(
            readOrKeepMark(
              refill.read(webhook, limit, queue.heldIdsOf(webhook)),
              webhook,
              options.logFailure
            )
          ).pipe(Effect.onInterrupt(() => Effect.sync(() => queue.endRefill(webhook))))
    queue.endRefill(webhook)
    if (rows === undefined) return admissionOf<C>([])
    if (rows.length < limit) queue.clearBacklogged(webhook, mark)
    else read.full = true
    return admissionOf(queue.admit(rows).admitted)
  })
  const next = Effect.suspend(() =>
    read.full ? refillAfter(queue, webhook, runOne, options) : Effect.void
  )
  return Effect.asVoid(runAdmission(queue, { acquire, first: next }, runOne, options))
}

/** Start the webhook's refill in a fiber of its own, when it is backlogged. */
const refillAfter = <C extends QueuedDelivery, A>(
  queue: DeliveryQueue,
  webhook: WebhookKey,
  runOne: (candidate: C) => Effect.Effect<A>,
  options: AdmitOptions<C>
): Effect.Effect<void> => {
  const { refill } = options
  if (refill === undefined || !queue.isBacklogged(webhook)) return Effect.void
  const key: WebhookKey = { tableName: webhook.tableName, webhookName: webhook.webhookName }
  return refill.fork(refillOnce(queue, key, runOne, { ...options, refill }))
}

/**
 * Admit `candidates` under the queue bound (a write's or the sweep's), run
 * each admitted one's series at once, and give each slot back when its series
 * ends. What was left in the outbox is logged once per webhook, and marks it
 * backlogged so its own series refill it.
 */
export const runAdmitted = <C extends QueuedDelivery, A>(
  queue: DeliveryQueue,
  candidates: readonly C[],
  runOne: (candidate: C) => Effect.Effect<A>,
  options: AdmitOptions<C> = {}
): Effect.Effect<Results<C, A>> => {
  const bound = options.bound ?? QUEUED_PER_WEBHOOK
  const log = options.log ?? ((message: string) => logWarning(message))
  const acquire = Effect.sync((): Admission<C> => {
    const { admitted, left } = queue.admit(candidates)
    if (options.markAtListed !== undefined) {
      webhooksListedAtLeast(candidates, options.markAtListed).forEach(queue.markBacklogged)
    }
    left.forEach((group) => log(queueFullMessage(group, bound)))
    return admissionOf(admitted)
  })
  return runAdmission(queue, { acquire }, runOne, options)
}
