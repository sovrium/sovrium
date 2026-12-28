/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The booking a submission to a form with an appointment question makes.
 *
 * Before anything is written the server re-derives the slot from the rules as
 * they are now and the rows as they are now: a start the rules would not offer
 * at this instant, whatever the reason, is refused exactly as a taken one is.
 * The row is then written with a seat from 1 to `capacity`, lowest first, each
 * attempt in its own savepoint of the submission's transaction: the table's
 * unique index over the start and the seat decides which of two visitors gets
 * a place, never a read followed by a write, and a lost attempt aborts
 * nothing. All seats taken: nothing is written.
 */

import { Data, Effect } from 'effect'
import {
  BookingRepository,
  type BookingColumns,
  type BookingDatabaseError,
} from '@/application/ports/repositories/forms/booking-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  appointmentQuestionOf,
  bookingColumnsOf,
  readOfferedSlot,
} from '@/application/use-cases/forms/booking-slots-program'
import { appointmentRulesOf } from '@/domain/models/app/forms/form-appointment-slot-service'
import { bookingAnswerVerdict } from '@/domain/models/app/forms/form-booking-answer-service'
import { seatClaimFailure } from '@/domain/models/app/forms/form-booking-seat-failure-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { readBusyTimes } from './booking-busy-times-program'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { AppointmentField } from '@/domain/models/app/forms/fields/appointment'

/** The one refusal of a start that has no free place, or is not offered: who holds it is never said. */
export class BookingSlotTakenError extends Data.TaggedError('BookingSlotTakenError') {}

/** A booking settled before the write: the slot, and the values its row is written with. */
export interface SettledBooking {
  readonly field: AppointmentField
  readonly columns: BookingColumns
  readonly capacity: number
  readonly start: number
  readonly end: number
  readonly timezone: string
  /** The bound values but the seat, which each attempt sets. */
  readonly values: Readonly<Record<string, unknown>>
}

/** A booking sent without a time: refused against the question, which names what is missing. */
export class BookingUnansweredError extends Data.TaggedError('BookingUnansweredError')<{
  readonly fieldName: string
  readonly label: string
}> {}

/** The refusal of a booking left without a time. */
const unansweredBooking = (field: AppointmentField) =>
  new BookingUnansweredError({ fieldName: field.name, label: field.label ?? field.name })

/**
 * The booking a submission asks, re-derived from the rules and the rows as
 * they are now; none when the form has no appointment question. A start that
 * is not offered now fails with {@link BookingSlotTakenError}.
 */
export const settleBooking = (
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>,
  env: App['env']
) =>
  Effect.gen(function* () {
    const field = appointmentQuestionOf(form)
    const rules = field === undefined ? undefined : appointmentRulesOf(field)
    if (field === undefined || rules === undefined) return undefined
    // A missing answer asks for a time; a present but malformed one is refused as not offered.
    const answer = bookingAnswerVerdict(body[field.name])
    if (answer === 'missing') return yield* unansweredBooking(field)
    if (answer === 'malformed') return yield* new BookingSlotTakenError()
    const columns = bookingColumnsOf(form, field)
    const now = serverNow(yield* ProcessEnv).getTime()
    // The host's calendars read again: a time she gave away since the page is refused.
    const busy = yield* readBusyTimes({ formName: form.name, field, env }, 'confirm')
    const slot = yield* readOfferedSlot({ rules, columns, start: answer.start, now, busy })
    if (slot === undefined) return yield* new BookingSlotTakenError()
    const timezone = answer.timezone ?? rules.zoneName
    return {
      field,
      columns,
      capacity: rules.capacity,
      start: slot.start,
      end: slot.end,
      timezone,
      values: {
        [columns.start]: new Date(slot.start).toISOString(),
        [columns.end]: new Date(slot.end).toISOString(),
        [columns.status]: 'confirmed',
        ...(columns.timezone === undefined ? {} : { [columns.timezone]: timezone }),
      },
    } satisfies SettledBooking
  }).pipe(Effect.withSpan('forms.settle-booking', { attributes: { form: form.name } }))

/**
 * Write the booked row with the lowest free seat: one attempt per seat, from
 * 1 to the capacity, each in its own savepoint, the seat index deciding. Every
 * seat taken fails with {@link BookingSlotTakenError}.
 */
export const claimSeat = <A, E, R>(
  booking: SettledBooking,
  write: (values: Readonly<Record<string, unknown>>) => Effect.Effect<A, E, R>
): Effect.Effect<A, E | BookingSlotTakenError, R> => {
  const attempt = (seat: number): Effect.Effect<A, E | BookingSlotTakenError, R> =>
    seat > booking.capacity
      ? Effect.fail(new BookingSlotTakenError())
      : write({ ...booking.values, [booking.columns.seat]: seat }).pipe(
          // The seat index's refusal, whatever the write path wrapped it in: the next seat.
          Effect.catchIf(
            (failure) => seatClaimFailure(failure, booking.columns) === 'seat-taken',
            () => attempt(seat + 1)
          )
        )
  return attempt(1).pipe(
    Effect.withSpan('forms.claim-seat', { attributes: { table: booking.columns.table } })
  )
}

/** The slot a submission booked, as its result reports it. */
export interface BookedSlot {
  readonly start: number
  readonly end: number
  readonly timezone: string
  readonly recordId: string
}

/**
 * The booking's own columns her answer shows, as the stored row holds them:
 * the row's `id` and the slot's start, end and zone. Never the seat or the
 * status: which place of a slot she holds is the host's to read, from the
 * table. Nothing for a submission booking none.
 */
export const bookedColumnsOf = (
  booking: SettledBooking | undefined,
  stored: Readonly<Record<string, unknown>> | undefined
): Readonly<Record<string, unknown>> => {
  if (booking === undefined || stored === undefined) return {}
  const { start, end, timezone } = booking.columns
  const columns = ['id', start, end, timezone].filter(
    (column): column is string => column !== undefined
  )
  return Object.fromEntries(columns.filter((c) => c in stored).map((c) => [c, stored[c]]))
}

/** The slot a submission booked, as its result reports it; nothing for one that booked none. */
export const bookedSlotOf = (
  booking: SettledBooking | undefined,
  recordId: string | undefined
): { readonly booking?: BookedSlot } =>
  booking === undefined || recordId === undefined
    ? {}
    : {
        booking: { start: booking.start, end: booking.end, timezone: booking.timezone, recordId },
      }

/**
 * Keep the private link of a booking just written, only its token's digest,
 * inside the submission's own transaction: a link that cannot be kept fails
 * the submission, which then leaves no row behind.
 */
export const keepBookingLink = (
  form: Readonly<Form>,
  booking: SettledBooking | undefined,
  link: {
    readonly digest: string | undefined
    readonly recordId: string | undefined
    readonly language?: string | undefined
  }
): Effect.Effect<void, BookingDatabaseError, BookingRepository | OrganizationBoundary> => {
  const { digest, recordId } = link
  if (booking === undefined || recordId === undefined || digest === undefined) return Effect.void
  return Effect.flatMap(BookingRepository, (bookings) =>
    bookings.saveLink({
      digest,
      formName: form.name,
      question: booking.field.name,
      tableName: booking.columns.table,
      recordId,
      language: link.language,
      moves: 0,
      startsAt: new Date(booking.start),
    })
  ).pipe(Effect.withSpan('forms.keep-booking-link', { attributes: { form: form.name } }))
}
