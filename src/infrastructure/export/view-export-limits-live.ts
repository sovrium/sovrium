/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Live `ViewExportLimits`: the counts behind an emailed view's hourly bounds
 * and a feed's reads, built with the server runtime and gone with it. The state
 * is built by the layer, not held by the module, so a server started again
 * counts afresh, as the manual says.
 */

import { Effect, Layer, Ref } from 'effect'
import { ViewExportLimits } from '@/application/ports/services/view-export-limits'
import type { ReservationCounts } from '@/domain/models/app/tables/email-export-bounds-service'
import type { FeedReadWindows } from '@/domain/models/app/tables/views/feed-service'

export const ViewExportLimitsLive = Layer.effect(
  ViewExportLimits,
  Effect.gen(function* () {
    return ViewExportLimits.of({
      emailedAddresses: yield* Ref.make<ReservationCounts>(new Map()),
      feedReads: yield* Ref.make<FeedReadWindows>(new Map()),
      feedsInFlight: yield* Ref.make<ReadonlySet<string>>(new Set()),
    })
  })
)
