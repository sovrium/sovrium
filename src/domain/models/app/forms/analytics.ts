/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Form Analytics Configuration
 *
 * Per-form opt-out for aggregate analytics. The default behavior (no
 * `analytics` block on a form) is `enabled: true` — every successful
 * submission feeds the unified `system.analytics_events` table and the
 * admin "Forms Responses" surface aggregates the form's
 * `dropOffByStep`, `submissionsPerDay`, and other rollups.
 *
 * Set `enabled: false` for forms handling sensitive data (PHI, PCI,
 * legal-hold submissions) that must NOT contribute to aggregate analytics.
 * Per-submission inspection (`/admin/forms/{name}/submissions/{id}`)
 * remains available regardless — the opt-out only excludes the form from
 * cross-submission aggregates and the global event stream.
 *
 * See the forms analytics and responses requirement for the admin
 * surface that consumes per-form aggregates.
 */
const consentPurpose = Schema.String.annotate({
  description:
    "Id of the purpose in the app's `consent` that the visitor must accept before this tracker loads. It must be declared there.",
}).pipe(Schema.check(Schema.isMinLength(1)))

const GoogleAnalyticsTrackerSchema = Schema.Struct({
  provider: Schema.Literal('google-analytics').annotate({ description: 'Google Analytics 4.' }),
  id: Schema.String.annotate({
    description: 'The measurement id, written G- followed by letters and digits.',
    examples: ['G-4XK2Q9PL7M'],
  }).pipe(Schema.check(Schema.isPattern(/^G-[A-Z0-9]{4,12}$/))),
  consent: consentPurpose,
})

const MetaPixelTrackerSchema = Schema.Struct({
  provider: Schema.Literal('meta-pixel').annotate({ description: 'The Meta Pixel.' }),
  id: Schema.String.annotate({
    description: 'The pixel id, 10 to 20 digits, written as text.',
    examples: ['1234567890123456'],
  }).pipe(Schema.check(Schema.isPattern(/^\d{10,20}$/))),
  consent: consentPurpose,
})

const GoogleAdsTrackerSchema = Schema.Struct({
  provider: Schema.Literal('google-ads').annotate({
    description: 'Google Ads conversion tracking.',
  }),
  id: Schema.String.annotate({
    description: 'The conversion id, written AW- followed by digits.',
    examples: ['AW-123456789'],
  }).pipe(Schema.check(Schema.isPattern(/^AW-\d{6,12}$/))),
  conversionLabel: Schema.String.annotate({
    description: 'The label of the conversion an accepted submission counts as.',
    examples: ['abcDEF123'],
  }).pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{4,40}$/))),
  consent: consentPurpose,
})

/**
 * One third-party tracker from a closed list, named by its id alone and held
 * behind a consent purpose; nothing but an id reaches the page.
 */
export const FormTrackerSchema = Schema.Union([
  GoogleAnalyticsTrackerSchema,
  MetaPixelTrackerSchema,
  GoogleAdsTrackerSchema,
]).annotate({
  identifier: 'FormTracker',
  title: 'Form Tracker',
  description:
    'A tracking pixel loaded on the form page once the visitor accepts its consent purpose, told of the visit and of an accepted submission, never of an answer.',
})

export const FormAnalyticsSchema = Schema.Struct({
  /**
   * When `false`, the form is excluded from aggregate analytics. When
   * omitted (or `true`), aggregate analytics apply. Default = `true`.
   */
  enabled: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'When false, this form is excluded from aggregate analytics and the system.analytics_events stream. Default = true.',
    })
  ),
  /** Third-party tracking pixels, each held behind a consent purpose. */
  trackers: Schema.optional(
    Schema.Array(FormTrackerSchema)
      .annotate({
        description:
          "Tracking pixels for the form page, at most one per provider: `google-analytics`, `meta-pixel` and `google-ads`. Each names a purpose of the app's `consent` and loads nothing until the visitor accepts it; Global Privacy Control and Do Not Track stop them. A tracker learns of the visit and of an accepted submission, never of an answer. They run on the form's own page only (its address, its `path`, each language), never where a page places it with `formRef` nor in a frame, and are refused beside `editAfterSubmit` or `saveAndResume`.",
      })
      .pipe(
        Schema.check(
          Schema.makeFilter((trackers) => {
            const providers = trackers.map((tracker) => tracker.provider)
            const repeated = providers.find((name, index) => providers.indexOf(name) !== index)
            return repeated === undefined
              ? true
              : `analytics.trackers: ${repeated} is listed twice; a form takes at most one tracker per provider`
          })
        )
      )
  ),
}).annotate({
  identifier: 'FormAnalytics',
  title: 'Form Analytics Configuration',
  description: 'Per-form opt-out for aggregate analytics (default: enabled when omitted)',
})

/** @public */
export type FormTracker = Schema.Schema.Type<typeof FormTrackerSchema>
/** @public */
export type FormAnalytics = Schema.Schema.Type<typeof FormAnalyticsSchema>
