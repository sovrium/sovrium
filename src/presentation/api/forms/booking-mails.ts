/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The booking mails a request sets off: the confirmation of a submission that
 * booked a slot, and the mail of a move or a cancellation made from the link.
 *
 * At most 10 booking mails go to one address per form in 24 hours (the seven
 * of one booking, a confirmation, five moves and a cancellation, fit within
 * it); past that a mail is not sent, the booking still stands, and one warning
 * line is logged without the address. The refusal is silent on purpose: an
 * answer telling the sender would tell her whether an address holds bookings.
 */

import { Effect } from 'effect'
import {
  mailBookingProgram,
  type BookingMailRequest,
} from '@/application/use-cases/forms/booking-mail-program'
import { appointmentQuestionOf } from '@/application/use-cases/forms/booking-slots-program'
import { logWarning } from '@/infrastructure/logging/logger'
import { mayMailBooking } from './booking-gate'
import type { BookedSlot } from '@/application/use-cases/forms/submit-form-booking'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** A mail sent within the address's ceiling; past it, one warning line and nothing else. */
export const mailWithinCeiling = (c: Context, request: BookingMailRequest) => {
  if (mayMailBooking(c, request.form.name, request.to)) return mailBookingProgram(request)
  return Effect.sync(() =>
    logWarning(
      `[forms] booking mail: not sent for form "${request.form.name}", its address reached 10 booking mails in 24 hours`
    )
  )
}

/** The address an accepted submission's answers name for the confirmation. */
const addressOf = (
  answers: Readonly<Record<string, unknown>>,
  record: Readonly<Record<string, unknown>>,
  name: string
): string | undefined => {
  const value = answers[name] ?? record[name]
  return typeof value === 'string' && value.includes('@') ? value : undefined
}

/** Mail the confirmation of a submission that booked a slot, with its private link. */
export const mailBookingConfirmation = (
  c: Context,
  input: {
    readonly app: Readonly<App>
    readonly form: Readonly<Form>
    readonly booking: BookedSlot | undefined
    readonly manageUrl: string | undefined
    readonly answers: Readonly<Record<string, unknown>>
    readonly record: Readonly<Record<string, unknown>>
    readonly lang: string | undefined
  }
) => {
  const field = appointmentQuestionOf(input.form)
  const { booking } = input
  const to = field === undefined ? undefined : addressOf(input.answers, input.record, field.email)
  if (field === undefined || booking === undefined || to === undefined) return Effect.void
  return mailWithinCeiling(c, {
    app: input.app,
    form: input.form,
    field,
    kind: 'confirmed',
    to,
    lang: input.lang,
    start: booking.start,
    end: booking.end,
    zone: booking.timezone,
    linkPath: input.manageUrl,
    event: {
      recordId: booking.recordId,
      table: input.form.submitTo.table ?? '',
      sequence: 0,
      stampMs: Date.now(),
    },
  })
}
