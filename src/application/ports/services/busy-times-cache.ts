/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { BusyInterval } from '@/domain/kernel/format/icalendar-busy'
import type {
  BusySourceLabel,
  BusySourceRead,
} from '@/domain/models/app/forms/form-appointment-busy-service'

/**
 * Where a server keeps the busy times it read from the host's calendars: one
 * copy per form, question and source, in memory only, holding the intervals
 * and the instant they were read on the process's monotonic clock (never the
 * app's clock, so a pinned development clock does not freeze its age).
 *
 * - A copy younger than `refreshMs` is used as it is; an older one is still
 *   used while one read of its source runs in the background.
 * - A source with no copy is read and waited for.
 * - At most one read of a source is in flight; every caller shares it, and a
 *   failed read keeps its source from being asked again for 60 seconds.
 * - `confirm` (a booking or a move) reads again and waits, unless a read a
 *   confirmation started finished within the last 10 seconds.
 * - A copy older than 24 hours is dropped.
 *
 * The store prints the operator's log lines (the form, the question, the
 * source's name and why), at most one per source per 10 minutes for the same
 * cause. It never sees an address: `read` is the read, already bound to it.
 */
export type BusyLookup =
  { readonly kind: 'copy'; readonly intervals: readonly BusyInterval[] } | { readonly kind: 'none' }

export interface BusyCopyRequest {
  readonly key: string
  readonly label: BusySourceLabel
  readonly refreshMs: number
  readonly purpose: 'view' | 'confirm'
  /** What the question does without a usable copy: the words its log line says. */
  readonly whenUnavailable: 'close' | 'open'
  /** One read of the source. */
  readonly read: Effect.Effect<BusySourceRead>
}

export class BusyTimesCache extends Context.Service<
  BusyTimesCache,
  {
    /** The copy to judge slots against, read first when the rules above say so. Never fails. */
    readonly copyOf: (request: BusyCopyRequest) => Effect.Effect<BusyLookup>
    /** Start a read in the background when the copy is missing or old; never waits. */
    readonly prefetch: (request: BusyCopyRequest) => Effect.Effect<void>
  }
>()('BusyTimesCache') {}
