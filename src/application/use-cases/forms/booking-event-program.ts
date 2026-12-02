/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import {
  bookingEventUid,
  bookingIcs,
  fillBookingWords,
} from '@/domain/models/app/forms/form-booking-words-service'
import {
  resolveInterpreterString,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** The address a mail is sent from when the operator named none, as the SMTP transport writes it. */
const DEFAULT_SENDER = 'noreply@sovrium.com'

/**
 * The host of a booking event's UID: the instance's public origin as its mail
 * links use it (`BASE_URL`, else the address it is reached at). One function,
 * so the mailed event and `event.ics` carry one UID.
 */
export const bookingUidHost = Effect.gen(function* () {
  const base = yield* (yield* ServerOrigin).current
  return new URL(base).host
}).pipe(Effect.withSpan('forms.booking-uid-host'))

/** The event's organizer: the app, at the address its mails come from. */
export const bookingOrganizer = Effect.fn('forms.booking-organizer')(function* (
  app: Readonly<App>
) {
  const env = yield* ProcessEnv
  return { name: mailDisplayNameOf(app), email: env['SMTP_FROM']?.trim() || DEFAULT_SENDER }
})

/** One booking as an iCalendar file: its stable UID, its sequence, the app as organizer. */
export const bookingEventFile = (input: {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly recordId: string
  readonly table: string
  readonly start: number
  readonly end: number
  readonly sequence: number
  readonly cancelled: boolean
  readonly lang: string | undefined
  readonly stampMs: number
}) =>
  Effect.gen(function* () {
    const { app, form, lang } = input
    const host = yield* bookingUidHost
    const title =
      lang === undefined || app.languages === undefined
        ? form.title
        : resolveTranslationPattern(form.title, lang, app.languages)
    return bookingIcs({
      uid: bookingEventUid({ recordId: input.recordId, table: input.table, form: form.name, host }),
      sequence: input.sequence,
      stampMs: input.stampMs,
      start: input.start,
      end: input.end,
      summary: title,
      description: fillBookingWords(
        resolveInterpreterString('booking.icsDescription', lang, app.languages),
        {}
      ),
      cancelled: input.cancelled,
      organizer: yield* bookingOrganizer(app),
    })
  }).pipe(Effect.withSpan('forms.booking-event-file', { attributes: { form: input.form.name } }))
