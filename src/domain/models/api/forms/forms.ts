/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * Form name schema — kebab-case, URL-safe, matches FormNameSchema in the
 * domain layer. Used as the canonical reference for `formRef` and form trigger.
 */
export const formNameSchema = Schema.String.annotate({
  description: 'Kebab-case unique form name',
}).pipe(
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(64), Schema.isPattern(/^[a-z][a-z0-9-]*$/))
)

/**
 * Layout mode for form rendering.
 */
export const formLayoutSchema = Schema.Literals([
  'single-page',
  'multi-step',
  'one-question',
]).annotate({ description: 'Form rendering layout' })

/**
 * Compact form summary used in list endpoints.
 */
export const formSummarySchema = Schema.Struct({
  id: Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0))),
  name: formNameSchema,
  title: Schema.String,
  path: optionalField(Schema.String),
  accessLevel: Schema.Literals(['public', 'authenticated', 'role-restricted']),
  isOpen: Schema.Boolean,
}).annotate({ identifier: 'FormSummary' })

/** Response of a form step: where the submitter goes next. */
export const formStepAdvanceResponseSchema = Schema.Struct({
  nextStepId: Schema.NullOr(
    Schema.String.annotate({ description: 'Next step id, or null when complete' })
  ),
})

/**
 * TypeScript types inferred from the schemas.
 * @public
 */
export type FormName = typeof formNameSchema.Type
/** @public */
export type FormLayout = typeof formLayoutSchema.Type
/** @public */
export type FormSummary = typeof formSummarySchema.Type

/**
 * The wire contract of a form's address suggestions:
 * `GET /api/forms/{name}/address-suggestions?q=…`.
 *
 * The route asks the operator's geocoder (a Nominatim-compatible `/search`
 * endpoint named by `GEOCODER_URL`) on the respondent's behalf, so the
 * respondent's browser never contacts it. The server sends the typed text and
 * the form's own settings (its language, its countries) and nothing that
 * identifies the respondent: no cookie, no forwarded address, no trace header.
 *
 * Answers: 200 with at most five suggestions; 400 for a query shorter than 3
 * or longer than 200 characters; 404 when the form does not exist, asks no
 * address with `autocomplete`, may not be answered by the caller, or the
 * operator set no geocoder; 429 with `Retry-After` past 30 lookups a minute
 * from one address on one form; 503 when the geocoder is refused by the
 * outbound check, is slow (3 seconds), or answers anything but a list. A 503
 * carries a fixed message: never the geocoder's address, its status or its
 * words.
 */

/** The text a respondent typed into the address search box. */
export const addressSuggestionsQuerySchema = Schema.Struct({
  q: Schema.String.annotate({
    description: 'The text typed into the address search box, from 3 to 200 characters.',
  }).pipe(Schema.check(Schema.isMinLength(3), Schema.isMaxLength(200))),
}).annotate({ identifier: 'AddressSuggestionsQuery' })

/** A part of a suggestion holds what the address question would accept: 200 characters. */
const addressPart = (description: string) =>
  optionalField(
    Schema.String.annotate({ description: `${description} At most 200 characters.` }).pipe(
      Schema.check(Schema.isMaxLength(200))
    )
  )

/** One address the geocoder found, split into the parts an address question asks. */
export const addressSuggestionSchema = Schema.Struct({
  label: Schema.String.annotate({
    description:
      'The whole address on one line, as the suggestion list shows it. At most 300 characters: a longer result is left out, never cut.',
  }).pipe(Schema.check(Schema.isMaxLength(300))),
  street: addressPart('House number and street.'),
  city: addressPart('Town or city.'),
  region: addressPart('State, region or county.'),
  postalCode: addressPart('Postal code.'),
  country: addressPart('Country name, in the language the form is shown in.'),
  latitude: Schema.Finite.annotate({ description: 'Latitude, from -90 to 90.' }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(-90), Schema.isLessThanOrEqualTo(90))
  ),
  longitude: Schema.Finite.annotate({ description: 'Longitude, from -180 to 180.' }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(-180), Schema.isLessThanOrEqualTo(180))
  ),
}).annotate({ identifier: 'AddressSuggestion' })

/** The suggestions for one query, best first. */
export const addressSuggestionsResponseSchema = Schema.Struct({
  suggestions: Schema.Array(addressSuggestionSchema)
    .annotate({ description: 'At most five addresses, best first; empty when none matched.' })
    .pipe(Schema.check(Schema.isMaxLength(5))),
}).annotate({ identifier: 'AddressSuggestionsResponse' })

/** The one refusal a geocoder failure is answered with, whatever went wrong. */
export const addressSuggestionsUnavailableSchema = Schema.Struct({
  success: Schema.Literal(false),
  error: Schema.Literal('address_suggestions_unavailable'),
  message: Schema.Literal('Address suggestions are unavailable.'),
  code: Schema.Literal('SERVICE_UNAVAILABLE'),
}).annotate({
  identifier: 'AddressSuggestionsUnavailable',
  description:
    'The geocoder could not be asked or did not answer in time. Fixed words: the geocoder, its address and its own error are never named.',
})

/** @public */
export type AddressSuggestionsQuery = Schema.Schema.Type<typeof addressSuggestionsQuerySchema>
/** @public */
export type AddressSuggestion = Schema.Schema.Type<typeof addressSuggestionSchema>
/** @public */
export type AddressSuggestionsResponse = Schema.Schema.Type<typeof addressSuggestionsResponseSchema>

// ── Appointment questions ──────────────────────────────────────────────────

/**
 * The wire contracts of an appointment question: the free slots a visitor is
 * offered, the answer a submission carries, and the private link's cancel and
 * reschedule calls. Every instant crosses the wire as ISO 8601 in UTC; the
 * visitor's local date, time and offset come computed by the server, so the
 * browser does no date arithmetic.
 */

/** An instant in UTC, ISO 8601 with a `Z`, to the minute or the second. */
const utcInstant = (description: string) =>
  Schema.String.annotate({ description }).pipe(
    Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/))
  )

/** A calendar date, YYYY-MM-DD. */
const calendarDate = (description: string) =>
  Schema.String.annotate({ description }).pipe(
    Schema.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/))
  )

/** An IANA time zone name, as the visitor's browser reports it. */
const timeZoneName = (description: string) =>
  Schema.String.annotate({ description }).pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(64))
  )

/** `GET /api/forms/{name}/slots`: one window of dates, in the visitor's zone. */
export const bookingSlotsQuerySchema = Schema.Struct({
  question: Schema.String.annotate({
    description: 'The name of the appointment question.',
  }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(64))),
  from: calendarDate('The first date asked, in the visitor’s time zone.'),
  to: calendarDate(
    'The last date asked, in the visitor’s time zone, at most 30 days after `from`.'
  ),
  tz: optionalField(
    timeZoneName(
      'The visitor’s time zone. An unknown or missing zone is answered in the host’s time zone.'
    )
  ),
}).annotate({ identifier: 'BookingSlotsQuery' })

/** One free slot. */
export const bookingSlotSchema = Schema.Struct({
  start: utcInstant('When the slot starts, in UTC.'),
  end: utcInstant('When the slot ends, in UTC.'),
  date: calendarDate('The date the slot starts on, in the time zone answered.'),
  time: Schema.String.annotate({
    description: 'The time the slot starts at, HH:MM in the time zone answered.',
  }).pipe(Schema.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/))),
  offset: Schema.String.annotate({
    description:
      'The time zone’s offset from UTC at that start, such as +01:00 or -04:00. Two slots read alike on a day the clocks go back differ by it.',
  }).pipe(Schema.check(Schema.isPattern(/^[+-]\d{2}:\d{2}$/))),
}).annotate({ identifier: 'BookingSlot' })

/** The free slots of the window asked, earliest first. */
export const bookingSlotsResponseSchema = Schema.Struct({
  timezone: timeZoneName('The time zone `date`, `time` and `offset` are written in.'),
  hostTimezone: timeZoneName('The host’s time zone, in which the availability is declared.'),
  slots: Schema.Array(bookingSlotSchema)
    .annotate({
      description:
        'Free slots only, earliest first: a slot whose places are all taken is left out, never marked. At most 8,928 (31 days of starts five minutes apart).',
    })
    .pipe(Schema.check(Schema.isMaxLength(8928))),
}).annotate({ identifier: 'BookingSlotsResponse' })

/** What an appointment question's answer carries in a submission. */
export const bookingAnswerSchema = Schema.Struct({
  start: utcInstant('The start of the slot chosen, in UTC, exactly as the slots route gave it.'),
  timezone: optionalField(
    timeZoneName('The time zone the visitor chose the slot in, kept for the emails.')
  ),
}).annotate({ identifier: 'BookingAnswer' })

/** `POST /api/forms/{name}/booking/{token}/reschedule`. */
export const bookingRescheduleRequestSchema = bookingAnswerSchema.annotate({
  identifier: 'BookingRescheduleRequest',
})

/** What a cancel or a reschedule through the private link answers. */
export const bookingManageResponseSchema = Schema.Struct({
  status: Schema.Literals(['cancelled', 'rescheduled']).annotate({
    description: 'What became of the booking.',
  }),
  start: utcInstant('The booking’s start, in UTC: the new one after a reschedule.'),
  end: utcInstant('The booking’s end, in UTC.'),
  manageUrl: optionalField(
    Schema.String.annotate({
      description:
        'After a move, the path of the new private link, /forms/{name}/booking/{token}; the previous link no longer works. Absent after a cancel.',
    }).pipe(
      Schema.check(Schema.isPattern(/^\/forms\/[a-z][a-z0-9-]*\/booking\/[A-Za-z0-9_-]{43}$/))
    )
  ),
}).annotate({ identifier: 'BookingManageResponse' })

/** The one refusal of a slot taken meanwhile, whoever took it. */
export const bookingSlotTakenSchema = Schema.Struct({
  success: Schema.Literal(false),
  error: Schema.Literal('slot_taken'),
  message: Schema.Literal('This time was just booked. Choose another one.'),
  code: Schema.Literal('CONFLICT'),
}).annotate({
  identifier: 'BookingSlotTaken',
  description:
    'The slot asked has no free place left, or is no longer offered. Fixed words: who holds it is never said.',
})

/**
 * The free times cannot be offered: a calendar of the host the question reads
 * busy times from could not be read and no recent copy of it is kept, under
 * the default `whenUnavailable: close`. Fixed words: which calendar, and why,
 * is the operator's log, never the answer.
 *
 * @public
 */
export const bookingTimesUnavailableSchema = Schema.Struct({
  success: Schema.Literal(false),
  error: Schema.Literal('booking_times_unavailable'),
  message: Schema.Literal('The free times cannot be read right now. Try again in a few minutes.'),
  code: Schema.Literal('SERVICE_UNAVAILABLE'),
}).annotate({
  identifier: 'BookingTimesUnavailable',
  description:
    'No time can be offered or booked until the host’s calendars are read again. Answered with Retry-After: 60.',
})

/** @public */
export type BookingSlotsQuery = Schema.Schema.Type<typeof bookingSlotsQuerySchema>
/** @public */
export type BookingSlot = Schema.Schema.Type<typeof bookingSlotSchema>
/** @public */
export type BookingSlotsResponse = Schema.Schema.Type<typeof bookingSlotsResponseSchema>
/** @public */
export type BookingAnswer = Schema.Schema.Type<typeof bookingAnswerSchema>
/** @public */
export type BookingTimesUnavailable = Schema.Schema.Type<typeof bookingTimesUnavailableSchema>
/** @public */
export type BookingManageResponse = Schema.Schema.Type<typeof bookingManageResponseSchema>
