/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How one live connection is sent its changes, in the order they came, when
 * each is first judged against the account's standing (a database read):
 *
 *  - a delivery that throws, or a standing that cannot be read, closes THAT
 *    connection and nothing else: it never blocks, delays or drops a later
 *    change, on that connection or another (each connection has its own chain,
 *    and a failure inside it is caught where it happens);
 *  - an account that no longer stands closes the connection, which is sent
 *    nothing more;
 *  - the changes waiting on a connection are bounded: past
 *    {@link MAX_PENDING_DELIVERIES} (a slow database), the connection is closed
 *    rather than queued further, and its client reconnects and reads afresh.
 *
 * With no standing to judge, each change is sent at once, and a send that
 * throws closes the connection the same way.
 */

import { REALTIME_TRANSPORT_CONFIG } from '@/domain/models/api/realtime/realtime'

/** The most changes one connection may have waiting on its standing. */
export const MAX_PENDING_DELIVERIES = 256

/** How long one judgement of a connection's standing answers the changes that follow it. */
export const STANDING_BURST_MS = 250

/**
 * How long a standing judged under an identity stamp that has not moved since
 * keeps answering: the interval of the connections' periodic re-check, the
 * bound this server already gives a change made outside its own doors.
 */
export const STANDING_UNDER_STAMP_MS = REALTIME_TRANSPORT_CONFIG.grantRecheckIntervalMs

/**
 * The newest identity stamp this server has read (the stamp every session
 * read carries, [internal ref] D8), or `undefined` when it vouches for nothing here:
 * an app whose sessions it does not remember, or no stamp read yet.
 */
export type StampSource = () => number | undefined

/** What a kept judgement reads of the world: the clock, and the identity stamp when there is one. */
export interface JudgementClock {
  readonly now?: () => number
  readonly stamp?: StampSource | undefined
}

/**
 * A standing judged at most once per burst: every change sent within
 * {@link STANDING_BURST_MS} of a judgement shares it, so a write of a hundred
 * rows costs the connection one read of its standing, not a hundred.
 *
 * With an identity stamp to compare, a judgement is kept for as long as the
 * stamp has not moved (up to {@link STANDING_UNDER_STAMP_MS}), so a quiet
 * account costs no read at all however many changes it is sent, and the first
 * change after the stamp moves is judged afresh, inside a burst or not. The
 * stamp moves on every write to the account, its sessions, groups and
 * assignments, and this server learns it at the next request that reads a
 * session (every signed-in request does); a move no request of this server has
 * read yet is seen once the kept judgement is older than the re-check
 * interval. Without a stamp, a change sent after the burst is judged afresh,
 * so an account that stops standing is sent nothing past the burst in which it
 * stopped.
 */
export const judgedPerBurst = (
  standing: () => Promise<boolean>,
  clock: JudgementClock = {}
): (() => Promise<boolean>) => {
  const now = clock.now ?? Date.now
  const last: { at: number; stamp: number | undefined; verdict: Promise<boolean> | undefined } = {
    at: 0,
    stamp: undefined,
    verdict: undefined,
  }
  return () => {
    const at = now()
    // Read before the standing, so a move landing during the read is judged next time.
    const stamp = clock.stamp?.()
    const age = at - last.at
    const within = age < STANDING_BURST_MS || (stamp !== undefined && age < STANDING_UNDER_STAMP_MS)
    if (last.verdict !== undefined && stamp === last.stamp && within) return last.verdict
    last.at = at
    last.stamp = stamp
    last.verdict = standing()
    return last.verdict
  }
}

/** What one connection's delivery needs: how a change is sent, how it closes, and the standing. */
export interface OrderedDeliveryTarget<M> {
  readonly send: (message: M) => void
  /** Close this connection; called at most once. */
  readonly close: () => void
  /** Whether the account still stands; absent when nothing is judged. */
  readonly standing?: (() => Promise<boolean>) | undefined
  /** The bound of waiting changes; {@link MAX_PENDING_DELIVERIES} by default. */
  readonly bound?: number
}

/** The function the connection's channel listener hands each change to. */
export const orderedDelivery = <M>(target: OrderedDeliveryTarget<M>): ((message: M) => void) => {
  const bound = target.bound ?? MAX_PENDING_DELIVERIES
  // The connection's own chain and its count: mutable by nature, owned by this closure alone.
  const state = { pending: Promise.resolve(), waiting: 0, closed: false }
  const closeOnce = (): void => {
    if (state.closed) return
    state.closed = true
    try {
      target.close()
    } catch {
      // Already closing: the transport's own teardown runs.
    }
  }
  const sendOrClose = (message: M): void => {
    try {
      target.send(message)
    } catch {
      closeOnce()
    }
  }
  const { standing } = target
  return (message) => {
    if (state.closed) return
    if (standing === undefined) return sendOrClose(message)
    if (state.waiting >= bound) return closeOnce()
    state.waiting += 1
    state.pending = state.pending.then(async () => {
      try {
        if (state.closed) return
        if (await standing()) sendOrClose(message)
        else closeOnce()
      } catch {
        closeOnce()
      } finally {
        state.waiting -= 1
      }
    })
    return undefined
  }
}

/** The most frames one connection may have waiting on their judgement. */
const MAX_PENDING_JUDGED = 256

/**
 * How the frames about a subject a connection follows (a record, under which
 * comments change) are sent: in the order they came, each only once `judge`
 * admits the subject again, so a reader who may no longer read it is sent
 * nothing more about it. Past {@link MAX_PENDING_JUDGED} waiting, a frame is
 * dropped; a judgement that throws sends nothing.
 */
export const judgedDelivery = <S, M>(
  judge: (subject: S) => Promise<boolean>,
  send: (message: M) => void
): ((subject: S, message: M) => void) => {
  const state = { pending: Promise.resolve(), waiting: 0 }
  return (subject, message) => {
    if (state.waiting >= MAX_PENDING_JUDGED) return
    state.waiting += 1
    state.pending = state.pending.then(async () => {
      try {
        if (await judge(subject).catch(() => false)) send(message)
      } finally {
        state.waiting -= 1
      }
    })
  }
}
