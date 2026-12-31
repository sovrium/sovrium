/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Built-in Analytics Configuration Schema
 *
 * Configures the first-party analytics engine.
 * When this property exists in the app config, analytics is enabled.
 * When omitted, no analytics endpoints are available.
 *
 * Configuration forms:
 * - `true` — Enable analytics with all defaults
 * - `false` — Explicitly disable analytics
 * - `{ ... }` — Enable analytics with custom options
 *
 * Design principles:
 * - No cookies: a server-computed visitor identifier, rotated daily, counts
 *   unique visitors
 * - No external dependencies
 * - Always honours Do Not Track and Global Privacy Control: a visitor whose
 *   browser sends either signal is never recorded (no option turns it off)
 * - One visitor's events within 30 minutes count as one session (fixed)
 * - Configurable data retention
 *
 * @example
 * ```typescript
 * // Enable with all defaults
 * true
 *
 * // Explicitly disabled
 * false
 *
 * // Custom retention and excluded paths
 * {
 *   retentionDays: 90,
 *   excludedPaths: ['/admin/*', '/api/*'],
 * }
 * ```
 */
export const BuiltInAnalyticsSchema = Schema.Union([
  Schema.Boolean,
  Schema.Struct({
    /**
     * Number of days to retain analytics data (optional).
     *
     * Must be between 1 and 730 days (2 years).
     * Defaults to 365 days. Data older than this is automatically purged.
     */
    retentionDays: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          title: 'Retention Days',
          description: 'Number of days to retain analytics data (1-730)',
          defaultNote: '365',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 730 }))
      )
    ),

    /**
     * URL path patterns to exclude from tracking (optional).
     *
     * Glob patterns matching page paths that should not be tracked.
     * Useful for excluding admin pages, API docs, or internal routes.
     */
    excludedPaths: Schema.optional(
      Schema.Array(
        Schema.String.annotate({
          description:
            'One glob pattern: `*` stands for any run of characters, `/` included; every other character, `?` included, stands for itself. A path matching it records no event: `/admin/*` excludes everything beneath `/admin`. On a multilingual app, `/en/pricing` excludes the English page only, and `/pricing` excludes that page in every language.',
        })
      ).pipe(
        Schema.annotate({
          title: 'Excluded Paths',
          description: 'Glob patterns for paths excluded from tracking',
        })
      )
    ),

    /**
     * Which fields each analytics event stores (optional).
     *
     * `audience-only` (the default) keeps what audience measurement needs and
     * drops the rest on the server, whatever the tracker sends. `full` stores
     * every field. Switching to `audience-only` also strips the now-excluded
     * fields from the events already stored, once, at the next start.
     */
    profile: Schema.optional(
      Schema.Literals(['audience-only', 'full']).annotate({
        title: 'Analytics Profile',
        description:
          'Which fields each event stores. `audience-only` keeps page paths without their query string, the referrer host, device, browser, operating system and language, and stores no UTM value, screen size or page title; outbound clicks keep their destination without its query string, and short-link clicks, QR scans and form submissions carry one shared visitor identifier instead of a per-visitor one. `full` also stores UTM values, screen size, page titles, full referrers and full destinations, with a per-visitor identifier on short-link clicks, QR scans and form submissions too.',
        defaultNote: 'audience-only',
      })
    ),
  }),
]).pipe(
  Schema.annotate({
    identifier: 'BuiltInAnalytics',
    title: 'Built-in Analytics Configuration',
    description:
      "First-party analytics engine. It sets no cookies and calls no external service; whether visitors must consent before it runs is the operator's to assess.",
    examples: [
      true,
      {
        retentionDays: 90,
        excludedPaths: ['/admin/*', '/api/*'],
      },
      false,
    ],
  })
)

/**
 * TypeScript type inferred from BuiltInAnalyticsSchema
 */
export type BuiltInAnalytics = Schema.Schema.Type<typeof BuiltInAnalyticsSchema>

/**
 * Encoded type of BuiltInAnalyticsSchema (what goes in before validation)
 * @public
 */
export type BuiltInAnalyticsEncoded = Schema.Codec.Encoded<typeof BuiltInAnalyticsSchema>
