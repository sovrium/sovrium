/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Effect } from 'effect'
import { EmailSender } from '@/application/ports/services/email-sender'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { startInTrackedBackground } from '@/application/use-cases/automations/tracked-background'
import { bookingEventFile } from '@/application/use-cases/forms/booking-event-program'
import { redactEmailAddresses } from '@/domain/kernel/sanitize/email-redaction'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import { appointmentDurationMinutes } from '@/domain/models/app/forms/fields/appointment'
import {
  bookingCancelledMail,
  bookingConfirmedMail,
  bookingMovedMail,
  fillBookingWords,
  type BookingMailFacts,
  type BookingWords,
} from '@/domain/models/app/forms/form-booking-words-service'
import {
  resolveInterpreterString,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import { logWarning } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { AppointmentField } from '@/domain/models/app/forms/fields/appointment'

/** The words of the visitor's language, the app's `sovrium.<key>` renames included. */
export const bookingWordsFor =
  (app: Readonly<App>, lang: string | undefined): BookingWords =>
  (key, values = {}) =>
    fillBookingWords(resolveInterpreterString(key, lang, app.languages), values)

/** One booking mail to send: which, to whom, about which booking. */
export interface BookingMailRequest {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly field: AppointmentField
  readonly kind: 'confirmed' | 'moved' | 'cancelled'
  readonly to: string
  readonly lang: string | undefined
  readonly start: number
  readonly end: number
  /** The zone the visitor booked in, else the host's. */
  readonly zone: string
  /** The private link's path: on a confirmation and a move. */
  readonly linkPath?: string | undefined
  readonly previousStart?: number | undefined
  /** The record and its table (the event's stable UID), and how many times it moved. */
  readonly event: {
    readonly recordId: string
    readonly table: string
    readonly sequence: number
    readonly stampMs: number
  }
}

/** A request with its addresses made absolute on the app's origin. */
type AddressedRequest = BookingMailRequest & {
  readonly link?: string | undefined
  readonly formUrl: string
}

/** The words of one mail: its subject and body, in the visitor's language. */
const bookingWords = (input: AddressedRequest) => {
  const words = bookingWordsFor(input.app, input.lang)
  const { app, form, lang } = input
  const title =
    lang === undefined || app.languages === undefined
      ? form.title
      : resolveTranslationPattern(form.title, lang, app.languages)
  const facts: BookingMailFacts = {
    title,
    start: input.start,
    end: input.end,
    zone: input.zone,
    lang,
    link: input.link,
    formUrl: input.formUrl,
    untilMinutes:
      input.field.manage?.until === undefined
        ? 0
        : appointmentDurationMinutes(input.field.manage.until),
    previousStart: input.previousStart,
  }
  const mail =
    input.kind === 'confirmed'
      ? bookingConfirmedMail(facts, words)
      : input.kind === 'moved'
        ? bookingMovedMail(facts, words)
        : bookingCancelledMail(facts, words)
  return { mail, cancelled: input.kind === 'cancelled' }
}

/** The mail, its event attached. */
const bookingMessage = (input: AddressedRequest, ics: string) => {
  const { mail, cancelled } = bookingWords(input)
  return {
    to: input.to,
    fromName: mailDisplayNameOf(input.app),
    ...mail,
    attachments: [
      {
        filename: 'booking.ics',
        contentType: `text/calendar; charset=utf-8; method=${cancelled ? 'CANCEL' : 'PUBLISH'}`,
        content: new TextEncoder().encode(ics),
      },
    ],
  }
}

/** Why a send failed, by its tag and its message with every address in it masked. */
const failureOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause) as { readonly _tag?: unknown; readonly message?: unknown }
  const tag = typeof error?._tag === 'string' ? error._tag : 'failure'
  const message = typeof error?.message === 'string' ? redactEmailAddresses(error.message) : ''
  return message === '' ? tag : `${tag}: ${message}`
}

/**
 * Send one booking mail in the background: the booking stands whatever
 * becomes of it. A failed send is logged by form and cause, never the address.
 */
export const mailBookingProgram = (input: BookingMailRequest) =>
  startInTrackedBackground(
    'mail',
    Effect.gen(function* () {
      const base = yield* (yield* ServerOrigin).current
      const addressed: AddressedRequest = {
        ...input,
        link: input.linkPath === undefined ? undefined : `${base}${input.linkPath}`,
        formUrl: `${base}/forms/${input.form.name}`,
      }
      const ics = yield* bookingEventFile({
        ...{ app: input.app, form: input.form, start: input.start, end: input.end },
        ...{ recordId: input.event.recordId, table: input.event.table, lang: input.lang },
        ...{ sequence: input.event.sequence, stampMs: input.event.stampMs },
        cancelled: input.kind === 'cancelled',
      })
      const mailer = yield* EmailSender
      yield* mailer.send(bookingMessage(addressed, ics))
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logWarning(
            `[forms] booking mail: not sent for form "${input.form.name}" (${failureOf(cause)})`
          )
        )
      ),
      // effect-swallow: logged above by form and cause (never the address); the booking is kept either way.
      Effect.ignore,
      Effect.withSpan('forms.send-booking-mail', { attributes: { form: input.form.name } })
    )
  ).pipe(Effect.withSpan('forms.mail-booking', { attributes: { form: input.form.name } }))
