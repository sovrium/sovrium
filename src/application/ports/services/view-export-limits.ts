/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The counts behind the bounds on a view taken out other than by downloading
 * it: the hourly counters of a view emailed from a page, and each feed's
 * reads (its trailing minute, and whether one is being answered now).
 *
 * Held by the server, from its start: the Live layer builds the state with the
 * server's runtime, so a server started again (or a second one booted in the
 * same process, as the E2E harness does) counts afresh, and two instances each
 * count their own. The rules over the state are `email-export-bounds-service.ts`
 * and `feed-service.ts`'s.
 */

import { Context, type Ref } from 'effect'
import type { ReservationCounts } from '@/domain/models/app/tables/email-export-bounds-service'
import type { FeedReadWindows } from '@/domain/models/app/tables/views/feed-service'

export class ViewExportLimits extends Context.Service<
  ViewExportLimits,
  {
    /** What emailed views reserved, per account, per recipient and for the instance. */
    readonly emailedAddresses: Ref.Ref<ReservationCounts>
    /** Each feed's reads in the trailing minute. */
    readonly feedReads: Ref.Ref<FeedReadWindows>
    /** The feeds being answered now: one read at a time per feed. */
    readonly feedsInFlight: Ref.Ref<ReadonlySet<string>>
  }
>()('ViewExportLimits') {}
