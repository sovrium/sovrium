/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bounds a server holds on a view taken out other than by downloading it,
 * applied to its own counts (`ViewExportLimits`): an emailed view's three
 * hourly counters, a feed's reads a minute, and a feed's single read in
 * flight. The rules are the domain's (`email-export-bounds-service.ts`,
 * `feed-service.ts`); each step here is one atomic update of the server's
 * state, so two requests at once share what is left.
 */

import { createHash } from 'node:crypto'
import { Clock, Effect, Ref } from 'effect'
import { ViewExportLimits } from '@/application/ports/services/view-export-limits'
import {
  reserveEmailExport,
  type ReservationVerdict,
} from '@/domain/models/app/tables/email-export-bounds-service'
import { countFeedRead, type FeedReadVerdict } from '@/domain/models/app/tables/views/feed-service'

/** A recipient's counter digest: her lower-cased address, hashed, never kept as written. */
const recipientDigest = (address: string): string =>
  createHash('sha256').update(address.toLowerCase(), 'utf8').digest('hex')

/**
 * Reserve one emailed view's addresses in the server's three hourly counters,
 * all or none, BEFORE its file is built: a send then refused for its size
 * keeps its reservation. `recipients` are the send's distinct addresses.
 */
export const reserveEmailedAddresses = (
  accountId: string,
  recipients: readonly string[]
): Effect.Effect<ReservationVerdict, never, ViewExportLimits> =>
  Effect.gen(function* () {
    const limits = yield* ViewExportLimits
    const nowMs = yield* Clock.currentTimeMillis
    const recipientDigests = recipients.map(recipientDigest)
    return yield* Ref.modify(limits.emailedAddresses, (counts) =>
      reserveEmailExport(counts, { accountId, recipientDigests, nowMs })
    )
  }).pipe(Effect.withSpan('tables.reserve-emailed-addresses'))

/** Count one read of the feed `budgetKey` against its minute. */
export const countFeedReadOf = (
  budgetKey: string
): Effect.Effect<FeedReadVerdict, never, ViewExportLimits> =>
  Effect.gen(function* () {
    const limits = yield* ViewExportLimits
    const nowMs = yield* Clock.currentTimeMillis
    return yield* Ref.modify(limits.feedReads, (windows) =>
      countFeedRead(windows, budgetKey, nowMs)
    )
  }).pipe(Effect.withSpan('tables.count-feed-read'))

/**
 * Answer the feed `budgetKey` with `read`, one read at a time: `undefined`
 * while another read of the same feed is being answered (the caller answers
 * 429), else `read`'s answer. The slot is given back however `read` ends.
 */
export const withSingleFeedRead = <A, E, R>(
  budgetKey: string,
  read: Effect.Effect<A, E, R>
): Effect.Effect<A | undefined, E, R | ViewExportLimits> =>
  Effect.gen(function* () {
    const { feedsInFlight } = yield* ViewExportLimits
    const take = Ref.modify(feedsInFlight, (inFlight) =>
      inFlight.has(budgetKey)
        ? ([false, inFlight] as const)
        : ([true, new Set([...inFlight, budgetKey])] as const)
    )
    const giveBack = Ref.update(
      feedsInFlight,
      (inFlight) => new Set([...inFlight].filter((key) => key !== budgetKey))
    )
    return yield* Effect.acquireUseRelease(
      take,
      (taken) => (taken ? read : Effect.undefined),
      (taken) => (taken ? giveBack : Effect.void)
    )
  }).pipe(Effect.withSpan('tables.with-single-feed-read'))
