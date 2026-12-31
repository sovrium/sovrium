/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { isValidEmail } from '@/domain/kernel/sanitize/email-validation'

/**
 * String schemas that both VALIDATE a format at runtime and declare it in the OpenAPI
 * document.
 *
 * The subtlety this module exists for: a `format` ANNOTATION alone is inert — it reaches
 * the document and rejects nothing. Conversely a `Schema.check` with a regex validates
 * but emits `pattern`, which CHANGES the document.
 *
 * `Schema.makeFilter` is the one combinator that does neither: it is a runtime
 * predicate carrying no JSON-Schema keyword, so pairing it with the annotation does both.
 */

/**
 * Build a format-annotated string whose predicate is invisible to JSON Schema.
 *
 * Each format is a FACTORY taking its annotations, not a constant to annotate
 * afterwards, and that is load-bearing rather than stylistic: Effect attaches
 * `.annotate()` to whatever it is called on, so annotating a checked schema
 * lands the description INSIDE the filter — where nothing reads it, and where
 * it silently disappears from the published document. Taking the annotations up
 * front applies them to the node before the check exists, which is the only
 * order that works, and makes the wrong order unwriteable.
 */
const formatted =
  (format: string, test: (value: string) => boolean, expected: string) =>
  (annotations: Readonly<Record<string, string>> = {}) =>
    Schema.String.annotate({ format, ...annotations }).pipe(
      Schema.check(Schema.makeFilter((value: string) => (test(value) ? undefined : expected)))
    )

/**
 * ISO 8601 date-time with a required offset and millisecond precision.
 */
export const isoDateTime = formatted(
  'date-time',
  (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|[+-]\d{2}:\d{2})$/.test(value),
  'an ISO 8601 date-time with an offset and millisecond precision'
)

/**
 * ISO 8601 date-time, offset optional and precision unconstrained.
 */
export const looseIsoDateTime = formatted(
  'date-time',
  (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(value),
  'an ISO 8601 date-time'
)

/**
 * EITHER a calendar day (`YYYY-MM-DD`) OR the loose ISO 8601 date-time
 * {@link looseIsoDateTime} accepts — the shape a period bound takes when a
 * reader may pick whole days (a date-range picker) or an exact instant.
 *
 * What a day MEANS is the reader's to resolve, not this schema's: a range
 * filter typically reads a day `from` as that day's first instant and a day
 * `to` as through its last, in the operator timezone. This combinator only
 * guarantees one of the two shapes arrives.
 *
 * The OpenAPI `format` is `date-or-date-time`: JSON Schema has no keyword for
 * "date or date-time", `format` is an open vocabulary, and claiming
 * `date-time` would mislead a generated client into refusing a day.
 */
export const looseIsoDateOrDateTime = formatted(
  'date-or-date-time',
  (value) =>
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value),
  'a calendar day (YYYY-MM-DD) or an ISO 8601 date-time'
)

/**
 * RFC 4122 UUID. Deliberately the LOOSE hex-dashed shape — Effect's own `isUUID()`
 * additionally demands a version nibble of 1-8, which would reject identifiers this API
 * accepts.
 */
export const uuid = formatted(
  'uuid',
  (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
  'a UUID'
)

/** Absolute URL: a scheme, `://`, then anything but white space. */
export const uri = formatted(
  'uri',
  (value) => /^[a-z][a-z0-9+.-]*:\/\/[^\s]+$/i.test(value),
  'an absolute URL'
)

/** Email address: the engine's one email check, at most 254 characters. */
export const email = formatted('email', isValidEmail, 'an email address')
