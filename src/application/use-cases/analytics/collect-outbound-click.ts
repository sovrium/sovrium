/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { profiledProperties } from '@/domain/models/app/analytics/analytics-profile-service'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import { AnalyticsRepository } from '../../ports/repositories/analytics/analytics-repository'
import { ProcessEnv } from '../../ports/services/process-env'
import { parseUserAgent } from './ua-parser'
import { visitorIdentifiers } from './visitor-hash'
import type { AnalyticsDatabaseError } from '../../ports/repositories/analytics/analytics-repository'
import type { VisitorSecret } from '../../ports/services/visitor-secret'
import type { AnalyticsProfile } from '@/domain/models/app/analytics/analytics-profile-service'

/** Input for recording a click on an outbound anchor in a rendered page. */
export interface CollectOutboundClickInput {
  readonly appName: string
  /** Absolute destination URL of the clicked anchor. */
  readonly href: string
  /** Destination hostname — becomes the event NAME. */
  readonly hostname: string
  /** The page the click happened on, not the destination. */
  readonly pagePath: string
  readonly ip: string
  readonly userAgent: string
  /** `audience-only` stores the destination and the page without their query strings. */
  readonly profile: AnalyticsProfile
}

/**
 * Record one `outbound_click`.
 *
 * A new `event_type` value in the existing `system.analytics_events` — no DDL,
 * no second table, no counter column. Every reader that
 * already aggregates `link_click` reads this population for free.
 *
 * `event_name` is the destination HOSTNAME rather than the full href, because
 * the hostname is the natural grouping key: "which partners do people actually
 * click?" is then answerable through the existing events reader without
 * extracting anything out of JSONB. The `href` is kept in `properties` for
 * the follow-up question.
 *
 * Property keys deliberately mirror a page view's (`deviceType`, `browserName`,
 * `osName`, `pagePath`), which is what lets the reused analytics readers
 * aggregate clicks with no per-type mapping layer.
 */
export const collectOutboundClick = (
  input: CollectOutboundClickInput
): Effect.Effect<void, AnalyticsDatabaseError, AnalyticsRepository | VisitorSecret> =>
  Effect.gen(function* () {
    const repo = yield* AnalyticsRepository

    const { visitorHash, sessionHash } = yield* visitorIdentifiers({
      address: input.ip,
      userAgent: input.userAgent,
      // The operator timezone (`SOVRIUM_TIMEZONE`, else UTC): its calendar day rotates the visitor identifier.
      timeZone: parseSovriumTimezone(yield* ProcessEnv).zoneId,
      profile: input.profile,
    })
    const { deviceType, browserName, osName } = parseUserAgent(input.userAgent)

    yield* repo.recordEvent({
      appName: input.appName,
      eventType: 'outbound_click',
      eventName: input.hostname,
      visitorHash,
      sessionHash,
      properties: profiledProperties(input.profile, 'outbound_click', {
        href: input.href,
        hostname: input.hostname,
        pagePath: input.pagePath,
        deviceType,
        browserName,
        osName,
      }),
    })
  }).pipe(Effect.withSpan('analytics.collect-outbound-click'))
