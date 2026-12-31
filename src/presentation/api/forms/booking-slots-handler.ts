/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/forms/:name/slots?question=&from=&to=&tz=` — the free slots of an
 * appointment question in one window of dates.
 *
 * - **404** (the forms' not-found body) for a form that does not exist, has no
 *   such question, takes no answers now, or that its gates refuse this caller.
 * - **400** with one fixed body for a malformed date or a window past 31 dates.
 * - **429** with `Retry-After` past 60 reads a minute from one address on one form.
 * - Free slots only, each its five times: a full slot is left out, never
 *   marked, and nothing says who holds a place or how many remain.
 * - **503** with `Retry-After: 60` while a calendar of the host the question
 *   reads busy times from cannot be read (`whenUnavailable: close`).
 * - Every answer carries `Cache-Control: no-store`.
 */

import { DateTime, Effect, Option } from 'effect'
import { readBusyTimes } from '@/application/use-cases/forms/booking-busy-times-program'
import {
  bookingColumnsOf,
  readFreeSlots,
} from '@/application/use-cases/forms/booking-slots-program'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  bookingSlotsQuerySchema,
  bookingSlotsResponseSchema,
} from '@/domain/models/api/forms/forms'
import {
  appointmentRulesOf,
  daysBetween,
  MAX_SLOT_WINDOW_DATES,
  type AppointmentRules,
} from '@/domain/models/app/forms/form-appointment-slot-service'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import { bookingFormOf, bookingNow, pastBookingCeiling } from './booking-gate'
import { timesUnavailable } from './booking-times-unavailable'
import { runFormProgram } from './form-program'
import { formNotFound } from './submission-refusals'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { AppointmentField } from '@/domain/models/app/forms/fields/appointment'
import type { Context } from 'hono'

/** The one refusal of a malformed window. */
const invalidWindow = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'invalid_slots_query',
      message: 'Ask from one date to another, at most 31 days, as YYYY-MM-DD.',
      code: ApiErrorCode.BAD_REQUEST,
    }),
    400
  )

/** The zone a window is answered in: the one asked when the runtime knows it, else the host's. */
export const answeredZone = (
  rules: AppointmentRules,
  asked: string | undefined
): { readonly name: string; readonly zone: DateTime.TimeZone } => {
  const known =
    asked === undefined ? undefined : Option.getOrUndefined(DateTime.zoneMakeNamed(asked))
  return known === undefined || asked === undefined
    ? { name: rules.zoneName, zone: rules.zone }
    : { name: asked, zone: known }
}

/** The window a query asks, when it is well formed: real dates, at most 31 of them. */
export const slotsWindowOf = (query: Readonly<Record<string, string | undefined>>) => {
  const decoded = decodeSafe(bookingSlotsQuerySchema)({
    question: query['question'] ?? '',
    from: query['from'] ?? '',
    to: query['to'] ?? '',
    ...(query['tz'] === undefined ? {} : { tz: query['tz'] }),
  })
  if (!decoded.success) return undefined
  const span = daysBetween(decoded.data.from, decoded.data.to)
  return Number.isNaN(span) || span < 0 || span >= MAX_SLOT_WINDOW_DATES ? undefined : decoded.data
}

/** The free slots of a window, shaped by the wire contract. */
export const slotsAnswer = (
  booking: { readonly form: Readonly<Form>; readonly field: AppointmentField },
  window: { readonly from: string; readonly to: string; readonly tz?: string | undefined },
  env: App['env'],
  ownRecordId?: string
) =>
  Effect.gen(function* () {
    const rules = appointmentRulesOf(booking.field)!
    const shown = answeredZone(rules, window.tz)
    // The kept copy of the host's calendars: the same work for every visitor and every slot asked.
    const question = { formName: booking.form.name, field: booking.field, env }
    const busy = yield* readBusyTimes(question, 'view')
    const slots = yield* readFreeSlots({
      rules,
      columns: bookingColumnsOf(booking.form, booking.field),
      window: { from: window.from, to: window.to, zone: shown.zone },
      now: yield* bookingNow,
      ownRecordId,
      busy,
    })
    return { timezone: shown.name, hostTimezone: rules.zoneName, slots }
  })

/** `GET /api/forms/:name/slots` */
export const handleBookingSlots = (c: Context, app: App): Promise<Response> => {
  // Every answer is of this instant: no cache keeps one.
  c.header('Cache-Control', 'no-store')
  return runFormProgram(
    c,
    Effect.gen(function* () {
      const name = c.req.param('name') ?? ''
      // Counted before anything is read: a request past the ceiling costs no database read.
      const limited = pastBookingCeiling(c, 'slots', name)
      if (limited !== undefined) return limited
      const booking = yield* bookingFormOf(c, app, { name, question: c.req.query('question') })
      if (booking === undefined) return formNotFound(c)
      const window = slotsWindowOf(c.req.query())
      if (window === undefined) return invalidWindow(c)
      // Only an unreadable calendar is the 503; any other failure is the server error it is.
      return yield* slotsAnswer(booking, window, app.env).pipe(
        Effect.map((answer) => shapedJson(c, answer, bookingSlotsResponseSchema)),
        Effect.catchTag('BookingTimesUnavailableError', () => Effect.succeed(timesUnavailable(c)))
      )
    })
  )
}
