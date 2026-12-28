/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a booking's private link does: open the booking, cancel it, move it.
 *
 * A link is found by the SHA-256 digest of its token, never compared as a
 * secret. It works while its booking is confirmed, not in the trash, and
 * `now < start − manage.until`; otherwise, and for an action the form switched
 * off, it is answered as unknown (`undefined`), so every dead link gets one
 * answer. A cancel spends the link; a move spends it and issues a new one, at
 * most five times. Both are written through the one records update path, the
 * change recorded as the booking's, made through its link.
 */

import { Data, Effect } from 'effect'
import {
  BookingRepository,
  type BookingColumns,
  type BookingLink,
  type BookingRecord,
} from '@/application/ports/repositories/forms/booking-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { NAMES_NO_FILE } from '@/application/use-cases/buckets/files-named-by'
import {
  appointmentQuestionOf,
  bookingColumnsOf,
  readOfferedSlot,
} from '@/application/use-cases/forms/booking-slots-program'
import {
  BookingSlotTakenError,
  claimSeat,
  type SettledBooking,
} from '@/application/use-cases/forms/submit-form-booking'
import { updateRecordWithSideEffects } from '@/application/use-cases/tables/record-write-roads'
import { appointmentDurationMinutes } from '@/domain/models/app/forms/fields/appointment'
import {
  appointmentRulesOf,
  type AppointmentRules,
} from '@/domain/models/app/forms/form-appointment-slot-service'
import { seatClaimFailure } from '@/domain/models/app/forms/form-booking-seat-failure-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { readBusyTimes } from './booking-busy-times-program'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { AppointmentField } from '@/domain/models/app/forms/fields/appointment'

/** The most times one booking moves. */
export const MAX_BOOKING_MOVES = 5

/** A link another change spent first: answered as every dead link is, nothing changed. */
export class BookingLinkDeadError extends Data.TaggedError('BookingLinkDeadError') {}

/** A sixth move: refused, the booking unchanged. */
export class BookingMovedTooOftenError extends Data.TaggedError('BookingMovedTooOftenError') {}

/** A booking its link opened: the form, the question, its rules, the link and the row. */
export interface OpenedBooking {
  readonly form: Readonly<Form>
  readonly field: AppointmentField
  readonly rules: AppointmentRules
  readonly columns: BookingColumns
  readonly link: BookingLink
  readonly booking: BookingRecord
}

/** The minutes before the start a link stops working. */
const untilMinutesOf = (field: AppointmentField): number =>
  field.manage?.until === undefined ? 0 : appointmentDurationMinutes(field.manage.until)

/** The form and question a link names, when the form still asks it. */
const questionOfLink = (app: Readonly<App>, link: BookingLink) => {
  const form = app.forms?.find((candidate) => candidate.name === link.formName)
  const field = form === undefined ? undefined : appointmentQuestionOf(form, link.question)
  const rules = field === undefined ? undefined : appointmentRulesOf(field)
  return form === undefined || field === undefined || rules === undefined
    ? undefined
    : { form, field, rules }
}

/** Whether a booking still answers to its link at `now`. */
const isLive = (booking: BookingRecord, field: AppointmentField, now: number): boolean =>
  booking.status === 'confirmed' &&
  booking.seat !== undefined &&
  now < booking.start - untilMinutesOf(field) * 60_000

/**
 * The booking a link opens on this form, at the app's clock; none for a link
 * that is unknown, of another form, spent, expired or of a booking cancelled,
 * trashed or deleted.
 */
export const openBookingLink = (input: {
  readonly app: Readonly<App>
  readonly formName: string
  readonly digest: string
}) =>
  Effect.gen(function* () {
    const bookings = yield* BookingRepository
    const link = yield* bookings.findLink(input.digest)
    if (link === undefined || link.formName !== input.formName) return undefined
    const asked = questionOfLink(input.app, link)
    if (asked === undefined) return undefined
    const columns = bookingColumnsOf(asked.form, asked.field)
    const booking = yield* bookings.readBooking(
      { ...columns, email: asked.field.email },
      link.recordId
    )
    const now = serverNow(yield* ProcessEnv).getTime()
    if (booking === undefined || !isLive(booking, asked.field, now)) return undefined
    return { ...asked, columns, link, booking } satisfies OpenedBooking
  }).pipe(Effect.withSpan('forms.open-booking-link', { attributes: { form: input.formName } }))

/** Update the booked row through the one records update path, as the system, recorded as the link's. */
const updateBooking = (
  input: { readonly app: Readonly<App>; readonly opened: OpenedBooking },
  change: {
    readonly fields: Readonly<Record<string, unknown>>
    readonly booking: 'cancelled' | 'rescheduled'
    readonly forgetDerivedVariants: (key: string) => void
  }
) => {
  const { opened } = input
  const session = buildSystemSession()
  return updateRecordWithSideEffects({
    session,
    app: input.app,
    tableName: opened.columns.table,
    recordId: opened.booking.id,
    fields: { ...change.fields },
    // The form writes with its own authority: the columns its question binds.
    userRole: 'admin',
    userGroups: [],
    linkReader: { session, role: '', judgedByForm: true },
    auditContext: { form: opened.form.name, question: opened.field.name, booking: change.booking },
    // The link changes the booking's own columns, none of them an attachment.
    filesNamedBy: NAMES_NO_FILE,
    replacedFiles: 'keep',
    forgetDerivedVariants: change.forgetDerivedVariants,
  })
}

/**
 * Cancel a booking from its link: `status` becomes `cancelled`, `seat` is
 * emptied (the place is free again), and the link is spent. None when the
 * form does not let its visitors cancel.
 */
export const cancelBookingProgram = (input: {
  readonly app: Readonly<App>
  readonly opened: OpenedBooking
  readonly forgetDerivedVariants: (key: string) => void
}) =>
  Effect.gen(function* () {
    const { opened } = input
    if (opened.field.manage?.cancel === false) return undefined
    const { status, seat } = opened.columns
    // One transaction, the link spent first: of two changes sent with one link, one is made.
    const spent = yield* Effect.flatMap(RecordWriteUnit, (unit) =>
      unit.inOneTransaction(
        // Written as the system, whoever holds the link.
        undefined,
        Effect.gen(function* () {
          const link = yield* spendOrDead(opened)
          yield* updateBooking(input, {
            fields: { [status]: 'cancelled', [seat]: null },
            booking: 'cancelled',
            forgetDerivedVariants: input.forgetDerivedVariants,
          })
          return link
        })
      )
    )
    return { start: opened.booking.start, end: opened.booking.end, moves: spent.moves }
  }).pipe(Effect.withSpan('forms.cancel-booking', { attributes: { form: input.opened.form.name } }))

/**
 * Spend the link's row inside the change's transaction, then hold the booked
 * row and check it still is what the link opened: confirmed, holding the seat
 * read. A link already spent, or a row changed meanwhile, is a dead link, and
 * the transaction writes nothing.
 */
const spendOrDead = (opened: OpenedBooking) =>
  Effect.gen(function* () {
    const bookings = yield* BookingRepository
    const link = yield* bookings.spendLink(opened.link.digest)
    if (link === undefined) return yield* new BookingLinkDeadError()
    const columns = { ...opened.columns, email: opened.field.email }
    const row = yield* bookings.readBooking(columns, opened.booking.id, { lock: true })
    const unchanged =
      row !== undefined && row.status === 'confirmed' && row.seat === opened.booking.seat
    return unchanged ? link : yield* new BookingLinkDeadError()
  })

/** The values a moved booking's row takes, but its seat, which each attempt sets. */
const movedBooking = (
  opened: OpenedBooking,
  slot: { readonly start: number; readonly end: number },
  asked: string | undefined
): SettledBooking => {
  const { columns } = opened
  const timezone = asked ?? opened.booking.timezone ?? opened.rules.zoneName
  return {
    field: opened.field,
    columns,
    capacity: opened.rules.capacity,
    start: slot.start,
    end: slot.end,
    timezone,
    values: {
      [columns.start]: new Date(slot.start).toISOString(),
      [columns.end]: new Date(slot.end).toISOString(),
      ...(columns.timezone === undefined ? {} : { [columns.timezone]: timezone }),
    },
  }
}

/**
 * Move a booking from its link to another free slot: the same row takes the
 * new start, end and lowest free seat (its own place counts for nothing
 * against the slots it may take), the old link is spent and a new one kept.
 * A taken or unoffered start fails with the slot-taken refusal, a sixth move
 * with {@link BookingMovedTooOftenError}; both change nothing. None when the
 * form does not let its visitors move a booking.
 */
export const rescheduleBookingProgram = (input: {
  readonly app: Readonly<App>
  readonly opened: OpenedBooking
  readonly start: number
  readonly timezone?: string | undefined
  /** Digest of the new link's token. */
  readonly nextDigest: string
  readonly forgetDerivedVariants: (key: string) => void
}) =>
  Effect.gen(function* () {
    const { opened } = input
    if (opened.field.manage?.reschedule === false) return undefined
    if (opened.link.moves >= MAX_BOOKING_MOVES) return yield* new BookingMovedTooOftenError()
    const now = serverNow(yield* ProcessEnv).getTime()
    // The host's calendars read again, before the link is spent: unreadable, the link keeps working.
    const question = { formName: opened.form.name, field: opened.field, env: input.app.env }
    const busy = yield* readBusyTimes(question, 'confirm')
    const slot = yield* readOfferedSlot({
      ...{ rules: opened.rules, columns: opened.columns, start: input.start, now, busy },
      ownRecordId: opened.booking.id,
    })
    if (slot === undefined) return yield* new BookingSlotTakenError()
    const settled = movedBooking(opened, slot, input.timezone)
    const write = (values: Readonly<Record<string, unknown>>) =>
      updateBooking(input, {
        fields: values,
        booking: 'rescheduled',
        forgetDerivedVariants: input.forgetDerivedVariants,
      })
    // One transaction: the link spent first, the seat claimed, the new link kept. A refusal
    // anywhere rolls all of it back, so the link spent keeps working.
    const change = Effect.flatMap(RecordWriteUnit, (unit) =>
      unit.inOneTransaction(
        undefined, // Written as the system, whoever holds the link.
        Effect.gen(function* () {
          const link = yield* spendOrDead(opened)
          if (link.moves >= MAX_BOOKING_MOVES) return yield* new BookingMovedTooOftenError()
          yield* claimSeat(settled, write)
          const next = { ...link, digest: input.nextDigest, moves: link.moves + 1 }
          yield* (yield* BookingRepository).saveLink({ ...next, startsAt: new Date(slot.start) })
          return next.moves
        })
      )
    )
    // A deadlock or a serialisation failure (two moves swapping their times) is tried once
    // more, then answered as a time taken: the transaction rolled back, the link still works.
    const retried = (failure: unknown) => seatClaimFailure(failure, opened.columns) === 'retry'
    const moves = yield* change.pipe(
      Effect.catchIf(retried, () =>
        change.pipe(Effect.catchIf(retried, () => Effect.fail(new BookingSlotTakenError())))
      )
    )
    return { ...slot, timezone: settled.timezone, moves, previousStart: opened.booking.start }
  }).pipe(
    Effect.withSpan('forms.reschedule-booking', { attributes: { form: input.opened.form.name } })
  )
