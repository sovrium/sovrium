/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The in-memory state one server owns: the counters, permits, queues and
 * clocks that bound what this server does at once, and that no database row
 * records.
 *
 * None of it is a module-level variable. One built per PROCESS is the same
 * thing for a process that runs one server, and the wrong thing for one that
 * runs several (`serverMode: 'inprocess'` boots many servers inside one
 * Playwright worker, `domain-runtime.ts` says why): a second server would share
 * the first one's bounds, and a value the first one installed would outlive its
 * stop.
 *
 * So the state is ONE service, built once per server inside the domain
 * layer (`domainLayerFor`), and the Lives that bound their work read it from
 * their context. A process that builds no server (a CLI verb, a unit test)
 * builds one of its own where it builds those Lives (`table-layer.ts`).
 *
 * A `--watch` hot swap keeps the domain runtime, so it keeps this state with
 * it (and installs its new handler in the same slot). A save that forces a full
 * restart stops the server and boots another, and the old server's state is
 * handed to it ({@link carryServerState}): the windows, the clock, the queue
 * marks, the permits, the turns and the last release check carry across, as
 * they would within one server, and only the handler slot is the new server's
 * own. A fresh start builds fresh state.
 */

import { Context, Effect, Layer } from 'effect'
import { makeRefinementPacing } from '@/infrastructure/ai/refinement-pacing'
import {
  makeRefinementTurns,
  type RefinementTurns,
} from '@/infrastructure/database/ai-refinement-turns'
import {
  makeReleaseCheckMemory,
  type ReleaseCheckMemory,
} from '@/infrastructure/process/release-check'
import {
  makeAnnouncementBursts,
  registerOpenBursts,
  type AnnouncementBursts,
} from '@/infrastructure/realtime/announcement-bursts'
import { publishRecordChanges } from '@/infrastructure/realtime/record-change-publisher'
import {
  makeDeliveryQueue,
  QUEUED_PER_WEBHOOK,
  type DeliveryQueue,
} from '@/infrastructure/webhooks/webhook-delivery-queue'
import {
  makeSelfRequestSlot,
  uninstallSelfRequestHandler,
  type SelfRequestSlot,
} from './self-request-handler'
import type { RequestAdmissionQueue } from './request-admission-queue'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { CarriedServerState } from '@/application/ports/services/server-instance'
import type { Semaphore } from 'effect'

/** When the webhook outbox's hourly retention last ran, in epoch milliseconds (`0`: never). */
export interface RetentionClock {
  at: number
}

/** Everything one server holds in memory. */
export interface ServerStateShape {
  /** The webhook outbox retention's clock (`webhook-outbox-retention.ts`). */
  readonly webhookRetention: RetentionClock
  /** The in-flight bound of each webhook, keyed by table and webhook name (`record-webhook-dispatcher-live.ts`). */
  readonly webhookPermits: Map<string, Semaphore.Semaphore>
  /** How many deliveries of each webhook wait on this server (`webhook-delivery-queue.ts`). */
  readonly webhookQueue: DeliveryQueue
  /** The turns of each AI field's refinements (`ai-refinement-turns.ts`). */
  readonly refinementTurns: RefinementTurns
  /** The in-flight permits and windows AI-field refinements are paced by (`refinement-pacing.ts`). */
  readonly refinementPacing: RefinementPacing['Service']
  /** The handler the server's listener serves, for its requests to its own origin (`self-request-handler.ts`). */
  readonly selfRequest: SelfRequestSlot
  /** Who is at work and who waits (`request-admission-queue.ts`), built by the first app mounted. */
  readonly requestAdmission: { queue: RequestAdmissionQueue | undefined }
  /** The automation writes held until their burst is published (`announcement-bursts.ts`). */
  readonly announcementBursts: AnnouncementBursts
  /** What the release checks found, and the notice printed (`release-check.ts`). */
  readonly releaseCheck: ReleaseCheckMemory
}

/** The state of the server whose runtime this is. */
export class ServerState extends Context.Service<ServerState, ServerStateShape>()('ServerState') {}

/** Fresh state, as a server starts with. */
export const makeServerState = (): ServerStateShape => ({
  webhookRetention: { at: 0 },
  webhookPermits: new Map(),
  webhookQueue: makeDeliveryQueue(QUEUED_PER_WEBHOOK),
  refinementTurns: makeRefinementTurns(),
  refinementPacing: makeRefinementPacing(),
  selfRequest: makeSelfRequestSlot(),
  requestAdmission: { queue: undefined },
  announcementBursts: makeAnnouncementBursts(publishRecordChanges),
  releaseCheck: makeReleaseCheckMemory(),
})

/**
 * The state a `--watch` restart boot takes over from the server it replaces:
 * everything but the handler slot, which belongs to the server that installs
 * in it, and the held bursts, which the old server publishes and closes as it
 * is released. The old server's release empties its own slot, never this one.
 */
export const carryServerState = (previous: ServerStateShape): ServerStateShape => ({
  ...previous,
  selfRequest: makeSelfRequestSlot(),
  announcementBursts: makeAnnouncementBursts(publishRecordChanges),
})

/** A server's state, as the application layers hand it to the server a restart boots. */
export class ServerStateCarrier implements CarriedServerState {
  readonly _tag = 'CarriedServerState' as const
  constructor(readonly state: ServerStateShape) {}
}

/** The state a carrier holds, or `undefined` for none (a fresh start). */
export const stateCarriedBy = (
  carried: CarriedServerState | undefined
): ServerStateShape | undefined =>
  carried instanceof ServerStateCarrier ? carried.state : undefined

/**
 * The state of one server: built once per runtime and released with it, as
 * every resource with a lifetime is (`Effect.acquireRelease`). Releasing it
 * uninstalls the handler the listener installed, so a stopped server no longer
 * answers requests to its own origin. Given the `previous` server's state (a
 * `--watch` restart), it carries that state over instead of starting fresh.
 */
export const serverStateLayer = (previous?: ServerStateShape) =>
  Layer.effect(
    ServerState,
    Effect.map(
      Effect.acquireRelease(
        Effect.sync(() => {
          const state = previous === undefined ? makeServerState() : carryServerState(previous)
          // Settled first by the notices published outside them (`announcement-bursts.ts`).
          return { state, unregister: registerOpenBursts(state.announcementBursts) }
        }),
        ({ state, unregister }) =>
          Effect.sync(() => {
            unregister()
            uninstallSelfRequestHandler(state.selfRequest)
            // A burst still held is published, never dropped with the server, and none opens after.
            state.announcementBursts.close()
          })
      ),
      ({ state }) => state
    )
  )

/** Fresh state for one server. */
export const ServerStateLive = serverStateLayer()
