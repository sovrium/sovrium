/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stores a short link's redirect reads and writes: the stored definition
 * of a slug the config does not declare, and the event one click or scan
 * writes. The click count a capped link is judged by is `countLinkClicks`
 * (`link-state.ts`), the number the console reads too.
 */

import { Effect } from 'effect'
import { AnalyticsRepository } from '@/application/ports/repositories/analytics/analytics-repository'
import {
  LinkRepository,
  type LinkRecord,
} from '@/application/ports/repositories/links/link-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { visitorIdentifiers } from '@/application/use-cases/analytics/visitor-hash'
import { SHARED_IDENTIFIERS } from '@/domain/models/app/analytics/analytics-profile-service'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import type { AnalyticsProfile } from '@/domain/models/app/analytics/analytics-profile-service'

/**
 * The stored row of `slug`, or `undefined` when there is none. A database that
 * cannot answer reads as no row: it must not take the config links down with
 * it, since a config-declared link is fully resolvable from memory and the
 * failure costs only the overlay.
 */
export const findStoredLink = (
  appName: string,
  slug: string
): Effect.Effect<LinkRecord | undefined, never, LinkRepository> =>
  Effect.gen(function* () {
    const repository = yield* LinkRepository
    return yield* repository.findBySlug({ appName, slug })
  }).pipe(
    Effect.withSpan('links.find-stored-link'),
    // effect-swallow: stated above — a config-declared link resolves entirely from memory, so losing the database row costs the overlay and nothing else.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * Write the event one click (`link_click`) or scan (`qr_scan`) of the link
 * `slug` makes. Under `audience-only` every click shares one visitor and
 * session identifier, so none can be tied back to the visitor who made it;
 * the count `maxClicks` reads is kept. `address` is read only under `full`.
 */
export const recordLinkClickEvent = Effect.fn('links.record-link-click-event')(function* (input: {
  readonly appName: string
  readonly eventType: 'link_click' | 'qr_scan'
  readonly slug: string
  readonly profile: AnalyticsProfile
  readonly address: () => string
  readonly userAgent: string
  readonly properties: Readonly<Record<string, unknown>>
}) {
  const repository = yield* AnalyticsRepository
  // The operator timezone (`SOVRIUM_TIMEZONE`, else UTC): its calendar day rotates the visitor identifier.
  const timeZone = parseSovriumTimezone(yield* ProcessEnv).zoneId
  const { visitorHash, sessionHash } =
    input.profile === 'full'
      ? yield* visitorIdentifiers({
          address: input.address(),
          userAgent: input.userAgent,
          timeZone,
          profile: 'full',
        })
      : SHARED_IDENTIFIERS
  yield* repository.recordEvent({
    appName: input.appName,
    eventType: input.eventType,
    eventName: input.slug,
    visitorHash,
    sessionHash,
    properties: input.properties,
  })
})
