/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import { prefetchBusyTimes } from '@/application/use-cases/forms/booking-busy-times-program'
import { OutboundHttpLive } from '@/infrastructure/egress/outbound-http-live'
import { BusyTimesCacheLive } from '@/infrastructure/forms/busy-times-cache-live'
import type { App } from '@/domain/models/app'

/**
 * The store of the busy times read from the hosts' calendars, and, as a
 * server's runtime is built (at a start and at each reload), one background
 * read of every source the app's appointment questions name, so the first
 * visitor rarely waits for one.
 *
 * The boot never waits for a read and is never refused by one: an unreadable
 * calendar is the store's to report, in the server's log. Only a server's own
 * boot reads (`atServerBoot`): a static build or a CLI verb asks no calendar.
 */
export const makeBusyTimesLayer = (
  app: App | undefined,
  host: { readonly atServerBoot?: boolean | undefined }
) =>
  host.atServerBoot === true && app !== undefined
    ? Layer.effectDiscard(prefetchBusyTimes(app)).pipe(
        Layer.provideMerge(BusyTimesCacheLive),
        Layer.provide(OutboundHttpLive)
      )
    : BusyTimesCacheLive
