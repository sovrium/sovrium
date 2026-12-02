/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The private link of a booking:
 *
 *   GET  /forms/:name/booking/:token                 the manage page
 *   GET  /api/forms/:name/booking/:token/slots       the slots a move may take
 *   POST /api/forms/:name/booking/:token/cancel      cancel (JSON, or the page after a native post)
 *   POST /api/forms/:name/booking/:token/reschedule  move, answering the new link
 *   GET  /api/forms/:name/booking/:token/event.ics   the booking as an event
 *
 * Every dead link (unknown, malformed, spent, expired, cancelled, trashed or
 * deleted booking, an action the form switched off, a form that does not
 * exist or that the caller may not answer) gets one 404: the forms'
 * not-found body on the API, one page on the page route, the same headers.
 * Every answer is private: never cached, indexed or framed, sending no
 * referrer. One address may ask 20 times a minute per form, a guess included.
 * No route reads a return address.
 */

import { Effect } from 'effect'
import { BookingTimesUnavailableError } from '@/application/use-cases/forms/booking-busy-times-program'
import { bookingEventFile } from '@/application/use-cases/forms/booking-event-program'
import {
  BookingLinkDeadError,
  BookingMovedTooOftenError,
  cancelBookingProgram,
  openBookingLink,
  rescheduleBookingProgram,
  type OpenedBooking,
} from '@/application/use-cases/forms/booking-link-programs'
import { BookingSlotTakenError } from '@/application/use-cases/forms/submit-form-booking'
import {
  bookingManageResponseSchema,
  bookingRescheduleRequestSchema,
  bookingSlotsResponseSchema,
} from '@/domain/models/api/forms/forms'
import { bookingAnswerOf } from '@/domain/models/app/forms/form-booking-answer-service'
import { bookingSequence } from '@/domain/models/app/forms/form-booking-words-service'
import { hashAccessToken, issueAccessToken } from '@/infrastructure/forms/access-token'
import { isEmailConfigured } from '@/infrastructure/process/env'
import { evictTransformCacheForKey } from '@/infrastructure/storage/transform-cache'
import { isOwnOrigin } from '@/presentation/api/middleware/cross-site-request-guard'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { bookingFormOf, bookingNow, pastBookingCeiling } from './booking-gate'
import { mailWithinCeiling } from './booking-mails'
import { bookingPathOf } from './booking-paths'
import { slotsAnswer, slotsWindowOf } from './booking-slots-handler'
import { timesUnavailable } from './booking-times-unavailable'
import { awaitForm, runFormProgram } from './form-program'
import { formNotFound } from './submission-refusals'
import { detectJsonClient, slotTaken } from './submission-responses'
import type { FormRenderers } from './form-renderers'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/** The headers of every answer of a booking's private link, the dead ones included. */
const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'Content-Security-Policy':
    "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
} as const

/** A token of the shape the issuer writes: 32 bytes, base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/

type BookingPageRenderer = FormRenderers['renderBookingPage']

const withPrivateHeaders = (c: Context): void => {
  Object.entries(PRIVATE_HEADERS).forEach(([name, value]) => c.header(name, value))
}

/** The one API answer of a dead link. */
const deadLink = (c: Context): Response => formNotFound(c)

/**
 * Whether a cancel or a move comes from another site: a browser saying so
 * (`Sec-Fetch-Site: cross-site` or `same-site`), or an `Origin` other than the
 * app's own. A request carrying neither (a script, a command line) is judged
 * by its token alone; a page sending no referrer posts `Origin: null`, judged
 * by `Sec-Fetch-Site`. Reading the page or its slots is never refused here.
 */
const isForeignChange = (c: Context): boolean => {
  if (c.req.method !== 'POST') return false
  const site = c.req.header('sec-fetch-site')
  if (site === 'cross-site' || site === 'same-site') return true
  const origin = c.req.header('origin')
  if (origin === undefined) return false
  return origin === 'null' ? site !== 'same-origin' : !isOwnOrigin(c, origin)
}

/**
 * The booking a request's link opens, behind the form's gate and the link
 * ceiling; a `Response` to answer with otherwise (the 429, or the dead link's).
 */
const openedFor = (c: Context, app: App, dead: (c: Context) => Response) =>
  Effect.gen(function* () {
    withPrivateHeaders(c)
    const name = c.req.param('name') ?? ''
    const token = c.req.param('token') ?? ''
    const limited = pastBookingCeiling(c, 'links', name)
    if (limited !== undefined) return limited
    if (!TOKEN.test(token) || isForeignChange(c)) return dead(c)
    const gated = yield* bookingFormOf(c, app, { name }, 'link')
    if (gated === undefined) return dead(c)
    const opened = yield* openBookingLink({ app, formName: name, digest: hashAccessToken(token) })
    return opened ?? dead(c)
  })

/** The paths of an open booking's link. */
const pathsOf = (opened: OpenedBooking, token: string) => {
  const base = `/api/forms/${opened.form.name}/booking/${token}`
  return { base, page: bookingPathOf(opened.form.name, token) }
}

/** The zone a booking's dates are written in: the visitor's, else the host's. */
const zoneOf = (opened: OpenedBooking): string => opened.booking.timezone ?? opened.rules.zoneName

/** What a live link's page shows: the booking, the actions its form allows, and what just happened. */
const liveView = (c: Context, opened: OpenedBooking, now: number) => {
  const token = c.req.param('token') ?? ''
  const { base, page } = pathsOf(opened, token)
  const { manage } = opened.field
  const zone = zoneOf(opened)
  return {
    kind: 'live' as const,
    formTitle: opened.form.title,
    start: opened.booking.start,
    end: opened.booking.end,
    zone,
    icsUrl: `${base}/event.ics`,
    ...(c.req.query('booked') === '1' ? { bookedPath: page } : {}),
    ...(c.req.query('moved') === '1'
      ? { moved: isEmailConfigured() ? ('mailed' as const) : ('kept' as const) }
      : {}),
    ...(manage?.cancel === false ? {} : { cancelUrl: `${base}/cancel` }),
    ...(manage?.reschedule === false
      ? {}
      : {
          picker: {
            mode: 'move',
            label: opened.field.label ?? opened.field.name,
            hostZone: opened.rules.zoneName,
            firstDate: new Date(opened.booking.start).toLocaleDateString('sv', { timeZone: zone }),
            now: new Date(now).toISOString(),
            until: new Date(now + opened.rules.horizonMs).toISOString(),
            slotsUrl: `${base}/slots`,
            moveUrl: `${base}/reschedule`,
          },
        }),
  }
}

/** `GET /forms/:name/booking/:token` */
const handlePage = (c: Context, app: App, render: BookingPageRenderer) => {
  const DEAD = new Response(null, { status: 404 })
  return runFormProgram(
    c,
    Effect.gen(function* () {
      const opened = yield* openedFor(c, app, () => DEAD)
      if (opened === DEAD) {
        const dead = yield* awaitForm(() => render(app, { kind: 'dead' }, {}))
        return c.html(dead, 404, PRIVATE_HEADERS)
      }
      if (opened instanceof Response) return opened
      const view = liveView(c, opened, yield* bookingNow)
      const html = yield* awaitForm(() => render(app, view, { lang: opened.link.language }))
      return c.html(html, 200, PRIVATE_HEADERS)
    })
  )
}

/** `GET /api/forms/:name/booking/:token/slots` */
const handleSlots = (c: Context, app: App) =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const opened = yield* openedFor(c, app, deadLink)
      if (opened instanceof Response) return opened
      const window = slotsWindowOf({ ...c.req.query(), question: opened.field.name })
      if (window === undefined) return deadLink(c)
      // Only an unreadable calendar is the 503; any other failure is the server error it is.
      return yield* slotsAnswer(opened, window, app.env, opened.booking.id).pipe(
        Effect.map((answer) => shapedJson(c, answer, bookingSlotsResponseSchema)),
        Effect.catchTag('BookingTimesUnavailableError', () => Effect.succeed(timesUnavailable(c)))
      )
    })
  )

/** `GET /api/forms/:name/booking/:token/event.ics` */
const handleEvent = (c: Context, app: App) =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const opened = yield* openedFor(c, app, deadLink)
      if (opened instanceof Response) return opened
      const ics = yield* bookingEventFile({
        ...{ app, form: opened.form, recordId: opened.booking.id, table: opened.columns.table },
        ...{ start: opened.booking.start, end: opened.booking.end, lang: opened.link.language },
        sequence: bookingSequence('moved', opened.link.moves),
        cancelled: false,
        stampMs: Date.now(),
      })
      return c.body(ics, 200, {
        ...PRIVATE_HEADERS,
        'Content-Type': 'text/calendar; charset=utf-8; method=PUBLISH',
        'Content-Disposition': 'attachment; filename="booking.ics"',
      })
    })
  )

/** The mail of a cancel or a move made from the link, to the address the booking holds. */
const mailChange = (
  c: Context,
  app: App,
  opened: OpenedBooking,
  change: {
    readonly kind: 'moved' | 'cancelled'
    readonly start: number
    readonly end: number
    readonly zone: string
    readonly sequence: number
    readonly linkPath?: string
    readonly previousStart?: number
  }
) => {
  const to = opened.booking.email
  if (to === undefined || to === '') return Effect.void
  return mailWithinCeiling(c, {
    ...{ app, form: opened.form, field: opened.field, kind: change.kind, to },
    lang: opened.link.language,
    ...{ start: change.start, end: change.end, zone: change.zone },
    linkPath: change.linkPath,
    previousStart: change.previousStart,
    event: {
      recordId: opened.booking.id,
      table: opened.columns.table,
      sequence: change.sequence,
      stampMs: Date.now(),
    },
  })
}

/** Whether the post came from the page's own form, which wants the page back. */
const wantsPage = (c: Context): boolean =>
  !detectJsonClient(c) && (c.req.header('accept') ?? '').includes('text/html')

/** `POST /api/forms/:name/booking/:token/cancel` */
const handleCancel = (c: Context, app: App, render: BookingPageRenderer) =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const opened = yield* openedFor(c, app, deadLink)
      if (opened instanceof Response) return opened
      const done = yield* cancelBookingProgram({
        app,
        opened,
        forgetDerivedVariants: evictTransformCacheForKey,
      }).pipe(Effect.catchTag('BookingLinkDeadError', () => Effect.void))
      if (done === undefined) return deadLink(c)
      const zone = zoneOf(opened)
      yield* mailChange(c, app, opened, {
        ...{ kind: 'cancelled', start: done.start, end: done.end, zone },
        // One more than the last event sent, so a calendar takes the cancellation over it.
        sequence: bookingSequence('cancelled', done.moves),
      })
      if (wantsPage(c)) {
        const view = {
          kind: 'cancelled',
          formPath: `/forms/${opened.form.name}`,
          start: done.start,
          zone,
        } as const
        const page = yield* awaitForm(() => render(app, view, { lang: opened.link.language }))
        return c.html(page, 200, PRIVATE_HEADERS)
      }
      return shapedJson(
        c,
        { status: 'cancelled', ...instantsOf(done) },
        bookingManageResponseSchema
      )
    })
  )

/** Two instants as the wire writes them. */
const instantsOf = (slot: { readonly start: number; readonly end: number }) => ({
  start: new Date(slot.start).toISOString().replace(/\.\d{3}Z$/, 'Z'),
  end: new Date(slot.end).toISOString().replace(/\.\d{3}Z$/, 'Z'),
})

/** The answer a move asks, decoded by its wire contract: the answer, or the 400 to send. */
const moveAnswerOf = async (c: Context) => {
  const decoded = await validateRequest(c, bookingRescheduleRequestSchema)
  return decoded.success ? (bookingAnswerOf(decoded.data) ?? slotTaken(c, true)) : decoded.response
}

/** `POST /api/forms/:name/booking/:token/reschedule` */
const handleReschedule = (c: Context, app: App) =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const opened = yield* openedFor(c, app, deadLink)
      if (opened instanceof Response) return opened
      // effect-promise: total -- `validateRequest` answers every malformed body with its 400.
      const answer = yield* Effect.promise(() => moveAnswerOf(c))
      if (answer instanceof Response) return answer
      const next = issueAccessToken()
      const moved = yield* rescheduleBookingProgram({
        app,
        opened,
        start: answer.start,
        timezone: answer.timezone,
        nextDigest: next.hash,
        forgetDerivedVariants: evictTransformCacheForKey,
      }).pipe(Effect.result)
      if (moved._tag === 'Failure') return moveRefusal(c, moved.failure)
      if (moved.success === undefined) return deadLink(c)
      const linkPath = bookingPathOf(opened.form.name, next.token)
      yield* mailChange(c, app, opened, {
        ...{ kind: 'moved', start: moved.success.start, end: moved.success.end },
        ...{ zone: moved.success.timezone, sequence: moved.success.moves, linkPath },
        previousStart: moved.success.previousStart,
      })
      return shapedJson(
        c,
        { status: 'rescheduled', ...instantsOf(moved.success), manageUrl: linkPath },
        bookingManageResponseSchema
      )
    })
  )

/** The 409 of a move refused: the slot taken, or a sixth move; any other failure is a fault. */
const moveRefusal = (c: Context, failure: unknown): Response => {
  if (failure instanceof BookingMovedTooOftenError) {
    return c.json(
      {
        success: false,
        error: 'booking_moved_too_often',
        message: 'This booking has been moved 5 times. Cancel it and book a new time.',
        code: 'CONFLICT',
      },
      409
    )
  }
  if (failure instanceof BookingSlotTakenError) return slotTaken(c, true)
  if (failure instanceof BookingTimesUnavailableError) return timesUnavailable(c)
  // Spent meanwhile by another change sent with the same link.
  if (failure instanceof BookingLinkDeadError) return deadLink(c)
  throw failure
}

/** The private link's routes. */
export const registerBookingLinkRoutes = (
  honoApp: Hono,
  app: App,
  render: BookingPageRenderer
): void => {
  honoApp.get('/forms/:name/booking/:token', (c) => handlePage(c, app, render))
  honoApp.get('/api/forms/:name/booking/:token/slots', (c) => handleSlots(c, app))
  honoApp.get('/api/forms/:name/booking/:token/event.ics', (c) => handleEvent(c, app))
  honoApp.post('/api/forms/:name/booking/:token/cancel', (c) => handleCancel(c, app, render))
  honoApp.post('/api/forms/:name/booking/:token/reschedule', (c) => handleReschedule(c, app))
}
