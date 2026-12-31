/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What every booking route of an appointment question shares: the form gate
 * (the same one its submission passes), the app's clock, and the per-address
 * ceilings, counted per server process, per form, per client address.
 *
 * - the slots route: 60 reads a minute;
 * - booking attempts (a submission carrying an appointment answer): 5 an hour;
 * - the private link's routes, together: 20 requests a minute;
 * - the booking mails to one address: 10 a day, counted by the address's digest.
 */

import { Context, Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { ServerEnv } from '@/application/ports/services/server-env'
import { appointmentQuestionOf } from '@/application/use-cases/forms/booking-slots-program'
import { hasReachedSubmissionCap } from '@/application/use-cases/forms/submit-form-ledger'
import { evaluateAvailabilityWindow } from '@/domain/models/app/forms/form-availability-flow'
import { bookingRecipientKey } from '@/domain/models/app/forms/form-booking-mail-bounds-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { publishedDomainContext } from '@/infrastructure/logging/request-effect'
import {
  createSlidingWindowLimiter,
  type SlidingWindowLimiter,
} from '@/infrastructure/process/sliding-window-limiter'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import { evaluateFormAccessForRequest } from './access-gate'
import { servedFormOf } from './draft-form-gate'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { AppointmentField } from '@/domain/models/app/forms/fields/appointment'
import type { Context as HonoContext } from 'hono'

/** The three ceilings, each a window and a count. */
export const BOOKING_CEILINGS = {
  slots: { windowMs: 60_000, maxRequests: 60 },
  bookings: { windowMs: 3_600_000, maxRequests: 5 },
  links: { windowMs: 60_000, maxRequests: 20 },
  mails: { windowMs: 86_400_000, maxRequests: 10 },
} as const

export type BookingCeiling = keyof typeof BOOKING_CEILINGS

/**
 * "Now" as the app answers it, read from the same `ProcessEnv` the use cases
 * read: `SOVRIUM_DEV_CLOCK` pins it on a development server only.
 */
export const bookingNow = Effect.gen(function* () {
  return serverNow(yield* ProcessEnv).getTime()
})

/**
 * The counts by ceiling, per running server: held by the server's own
 * services, which a reload keeps, so a restart starts with none.
 */
const limitersByServer = new WeakMap<object, ReadonlyMap<BookingCeiling, SlidingWindowLimiter>>()

/** The holder of a request served outside a server's services: this process. */
const OUTSIDE_A_SERVER = {}

const limiterOf = (c: HonoContext, ceiling: BookingCeiling): SlidingWindowLimiter => {
  const services = publishedDomainContext(c)
  const server = services === undefined ? OUTSIDE_A_SERVER : Context.get(services, ServerEnv)
  const known = limitersByServer.get(server)
  if (known !== undefined) return known.get(ceiling)!
  const fresh = new Map<BookingCeiling, SlidingWindowLimiter>(
    (Object.keys(BOOKING_CEILINGS) as BookingCeiling[]).map((key) => [
      key,
      createSlidingWindowLimiter(),
    ])
  )
  limitersByServer.set(server, fresh)
  return fresh.get(ceiling)!
}

/** The 429 a request past its ceiling gets, with `Retry-After`; none while under it. */
export const pastBookingCeiling = (
  c: HonoContext,
  ceiling: BookingCeiling,
  formName: string
): Response | undefined => {
  const decision = limiterOf(c, ceiling).consume(
    `${formName}\u0000${getRequestRateLimitKey(c)}`,
    BOOKING_CEILINGS[ceiling]
  )
  return decision.limited ? rateLimitedResponse(c, decision.retryAfter) : undefined
}

/** Whether the form takes answers now: open, and short of its answer cap. */
const takesAnswers = (form: Readonly<Form>) =>
  Effect.flatMap(bookingNow, (now) =>
    evaluateAvailabilityWindow(form.availability, now).kind === 'open'
      ? Effect.map(hasReachedSubmissionCap(form), (full) => !full)
      : Effect.succeed(false)
  )

/**
 * The form and its appointment question this caller may book through, behind
 * the same gate its submission passes (a draft, a country rule, its access
 * rule, its password, its opening and closing); none otherwise, so the caller
 * answers it as a form that does not exist.
 */
export const bookingFormOf = (
  c: HonoContext,
  app: Readonly<App>,
  asked: { readonly name: string; readonly question?: string | undefined },
  /**
   * `link`: a booking's private link, which outlives the form's opening
   * window, closing date and answer cap (a visitor can always cancel, and move
   * to a time the slot rules still offer); the form's existence, its draft
   * gate and its access rules still apply.
   */
  road: 'booking' | 'link' = 'booking'
) =>
  Effect.gen(function* () {
    const form = yield* servedFormOf(c, app, asked.name)
    const field = form === undefined ? undefined : appointmentQuestionOf(form, asked.question)
    if (form === undefined || field === undefined) return undefined
    if (road === 'booking' && !(yield* takesAnswers(form))) return undefined
    const { decision } = yield* evaluateFormAccessForRequest(c, form, app)
    return decision.kind === 'allow'
      ? ({ form, field } satisfies { readonly form: Form; readonly field: AppointmentField })
      : undefined
  })

/**
 * The 429 a booking attempt past five an hour gets, counted accepted or
 * refused, before any seat is tried; none for a submission booking nothing.
 */
export const bookingAttemptCeiling = (
  c: HonoContext,
  form: Readonly<Form>,
  submitted: Readonly<Record<string, unknown>>
): Response | undefined => {
  const field = appointmentQuestionOf(form)
  if (field === undefined || submitted[field.name] === undefined) return undefined
  return pastBookingCeiling(c, 'bookings', form.name)
}

/**
 * Whether one more booking mail may go to this address from this form: at
 * most 10 in 24 hours. Counted by the address's digest, never the address.
 */
export const mayMailBooking = (c: HonoContext, formName: string, address: string): boolean => {
  const digest = new Bun.CryptoHasher('sha256').update(bookingRecipientKey(address)).digest('hex')
  return !limiterOf(c, 'mails').consume(`${formName}\u0000${digest}`, BOOKING_CEILINGS.mails)
    .limited
}
