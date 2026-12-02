/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only page co-located
   with its `renderBookingPage` serialisation helper; never participates in HMR. */

/**
 * The page a booking's private link opens, and the one page every dead link
 * gets.
 *
 * A live link: « Your booking », the form's title under it, the slot in the
 * visitor's zone, the event file, and the actions the form allows. Cancelling asks
 * first, in an alert dialog the page opens without script (`commandfor`), and
 * posts natively. Moving opens the slot picker, which needs script.
 *
 * A dead link (unknown, malformed, spent, expired, switched off, or on a form
 * that does not exist): one page, the same bytes whatever the cause and
 * whatever the form, so it tells nothing apart. It names no form.
 */

import { renderToString } from 'react-dom/server'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  bookingDateLabel,
  bookingDurationText,
  bookingTimeLabel,
} from '@/domain/models/app/forms/form-booking-words-service'
import { findDeclaredDirection } from '@/domain/models/app/languages/language-detection'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { getVersionedCssPath } from '@/infrastructure/css/versioned-css-path'
import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { IslandImportMap } from '@/presentation/render/page/island-entry-script'
import { resolveDocumentLang } from './form-document-lang'
import { PICKER_WORDS } from './form-field-appointment'
import { resolveText } from './form-field-text'
import { FormHead } from './form-head'
import { FormRobotsTag } from './form-sharing-card'
import type { App } from '@/domain/models/app'

/** What a live link's page shows: the booking, and the actions its form allows. */
export interface LiveBookingView {
  readonly kind: 'live'
  readonly formTitle: string
  readonly start: number
  readonly end: number
  readonly zone: string
  readonly cancelUrl?: string | undefined
  readonly rescheduleUrl?: string | undefined
  readonly icsUrl: string
  /** The island's props for moving the booking, when the form allows a move. */
  readonly picker?: Readonly<Record<string, unknown>> | undefined
  /** Opened right after booking: the page says when it was booked, and holds the link. */
  readonly bookedPath?: string | undefined
  /** Opened right after a move: whether the new link was mailed, or is this page's address. */
  readonly moved?: 'mailed' | 'kept' | undefined
}

/** What a cancel or a move posted from the page answers it with. */
export interface DoneBookingView {
  readonly kind: 'cancelled' | 'moved'
  readonly formPath: string
  readonly start: number
  readonly zone: string
}

export type BookingView = LiveBookingView | DoneBookingView | { readonly kind: 'dead' }

type Word = (key: string, values?: Readonly<Record<string, string>>) => string

const CANCEL_DIALOG = 'booking-cancel'

/** shadcn's link: the primary ink, underlined, so a link never reads as plain text. */
const LINK_CLASS = 'text-primary underline underline-offset-4'

/** shadcn's alert anatomy, for what the page says once a booking or a move is done. */
const ALERT_CLASS = 'rounded-lg border px-4 py-3 text-sm'

/** What the page says beside its heading: shadcn's muted description. */
const NOTE_CLASS = 'text-muted-foreground text-sm'

/** What the page says right after a booking or a move, as an alert above the heading. */
function BookingStatus(props: {
  readonly view: LiveBookingView
  readonly word: Word
  readonly when: Readonly<Record<string, string>>
}): React.JSX.Element {
  const { view, word, when } = props
  return (
    <>
      {view.bookedPath !== undefined && (
        <div
          role="status"
          data-slot="alert"
          className={ALERT_CLASS}
        >
          <p>{word('booking.bookedFor', when)}</p>
          <p>
            <a
              href={view.bookedPath}
              className={LINK_CLASS}
            >
              {word('booking.manage')}
            </a>
          </p>
        </div>
      )}
      {view.moved !== undefined && (
        <p
          role="status"
          data-slot="alert"
          className={ALERT_CLASS}
        >
          {`${word('booking.movedTo', when)} ${word(
            view.moved === 'mailed' ? 'booking.newLinkSent' : 'booking.newLinkIsPage'
          )}`}
        </p>
      )}
    </>
  )
}

/**
 * A live booking: when, what, and its actions.
 *
 * @cssPart form:appointment
 */
function LiveBooking(props: {
  readonly view: LiveBookingView
  readonly word: Word
  readonly lang: string
}): React.JSX.Element {
  const { view, word, lang } = props
  const slot = word('booking.slotLine', {
    date: bookingDateLabel(view.start, view.zone, lang),
    time: bookingTimeLabel(view.start, view.zone),
    zone: view.zone,
    duration: bookingDurationText(Math.round((view.end - view.start) / 60_000), word),
  })
  const when = {
    date: bookingDateLabel(view.start, view.zone, lang),
    time: bookingTimeLabel(view.start, view.zone),
  }
  return (
    <>
      <BookingStatus
        view={view}
        word={word}
        when={when}
      />
      <h1 className="form-title">{word('booking.yours')}</h1>
      <p className={NOTE_CLASS}>{view.formTitle}</p>
      <p data-booking-slot="">{slot}</p>
      <p>
        <a
          href={view.icsUrl}
          className={LINK_CLASS}
        >
          {word('booking.addToCalendar')}
        </a>
      </p>
      {view.picker !== undefined && (
        <div
          role="group"
          aria-label={typeof view.picker['label'] === 'string' ? view.picker['label'] : undefined}
          data-island="booking-picker"
          data-island-props={JSON.stringify({
            ...view.picker,
            lang,
            words: Object.fromEntries(PICKER_WORDS.map((key) => [key, word(key)])),
          })}
        />
      )}
      {view.cancelUrl !== undefined && (
        <CancelAction
          action={view.cancelUrl}
          word={word}
        />
      )}
    </>
  )
}

/**
 * The cancel button, and the alert dialog it opens before anything is posted.
 *
 * @cssPart form:appointment
 */
function CancelAction(props: { readonly action: string; readonly word: Word }): React.JSX.Element {
  const { action, word } = props
  const destructive = computeButtonDefaultClasses({ variant: 'destructive' })
  return (
    <>
      <button
        {...buttonSlotAttributes()}
        type="button"
        className={destructive}
        {...{ commandfor: CANCEL_DIALOG, command: 'show-modal' }}
      >
        {word('booking.cancel')}
      </button>
      <dialog
        id={CANCEL_DIALOG}
        role="alertdialog"
        aria-labelledby={`${CANCEL_DIALOG}-title`}
        aria-describedby={`${CANCEL_DIALOG}-body`}
        className="bg-background text-foreground m-auto w-full max-w-[calc(100%-2rem)] rounded-lg border p-6 open:grid open:gap-4 sm:max-w-sm"
      >
        <h2
          id={`${CANCEL_DIALOG}-title`}
          data-slot="alert-dialog-title"
          className="text-lg font-semibold"
        >
          {word('booking.cancelTitle')}
        </h2>
        <p
          id={`${CANCEL_DIALOG}-body`}
          data-slot="alert-dialog-description"
          className={NOTE_CLASS}
        >
          {word('booking.cancelBody')}
        </p>
        <form
          method="post"
          action={action}
          data-slot="alert-dialog-footer"
          className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"
        >
          <button
            {...buttonSlotAttributes()}
            type="button"
            className={computeButtonDefaultClasses({ variant: 'outline' })}
            {...{ commandfor: CANCEL_DIALOG, command: 'close' }}
          >
            {word('booking.keep')}
          </button>
          <button
            {...buttonSlotAttributes()}
            type="submit"
            className={destructive}
          >
            {word('booking.cancel')}
          </button>
        </form>
      </dialog>
    </>
  )
}

/** The page after a cancel or a move posted from it. */
function DoneBooking(props: {
  readonly view: DoneBookingView
  readonly word: Word
  readonly lang: string
}): React.JSX.Element {
  const { view, word, lang } = props
  const when = {
    date: bookingDateLabel(view.start, view.zone, lang),
    time: bookingTimeLabel(view.start, view.zone),
  }
  return view.kind === 'cancelled' ? (
    <>
      <h1 className="form-title">{word('booking.cancelledPage')}</h1>
      <p>
        <a
          href={view.formPath}
          className={LINK_CLASS}
        >
          {word('booking.bookAnother')}
        </a>
      </p>
    </>
  ) : (
    <p
      role="status"
      data-slot="alert"
      className={ALERT_CLASS}
    >
      {word('booking.movedTo', when)}
    </p>
  )
}

/** The page of a dead link: the same words for every cause, naming no form. */
function DeadLink(props: { readonly word: Word }): React.JSX.Element {
  return (
    <>
      <h1 className="form-title">{props.word('booking.linkDead')}</h1>
      <p className="text-muted-foreground">{props.word('booking.linkDeadReason')}</p>
      <p className="text-muted-foreground">{props.word('booking.linkDeadNext')}</p>
    </>
  )
}

/** The whole page of a booking's private link, in the language the visitor booked in. */
export function renderBookingPage(
  app: Readonly<App>,
  view: BookingView,
  request: { readonly lang?: string | undefined; readonly islandEntryFile?: string | undefined }
): string {
  const lang = resolveDocumentLang(app.languages, view.kind === 'dead' ? undefined : request.lang)
  const word: Word = (key, values = {}) =>
    fillPlaceholders(resolveInterpreterString(key, lang, app.languages), values)
  const title = word(view.kind === 'dead' ? 'booking.linkDead' : 'booking.yours')
  const html = renderToString(
    <html
      lang={lang}
      dir={findDeclaredDirection(app.languages, lang)}
    >
      <FormHead
        title={title}
        description={title}
        cssHref={getVersionedCssPath(app)}
        app={app}
        robots={<FormRobotsTag noindex={true} />}
      />
      <body>
        <main className="form-page form-booking">
          {view.kind === 'dead' && <DeadLink word={word} />}
          {view.kind === 'live' && (
            <LiveBooking
              view={{
                ...view,
                formTitle: resolveText(view.formTitle, app.languages, view.formTitle, lang),
              }}
              word={word}
              lang={lang}
            />
          )}
          {(view.kind === 'cancelled' || view.kind === 'moved') && (
            <DoneBooking
              view={view}
              word={word}
              lang={lang}
            />
          )}
        </main>
        {request.islandEntryFile !== undefined && (
          <>
            <IslandImportMap islandEntryFile={request.islandEntryFile} />
            <script
              src={`/assets/islands/${request.islandEntryFile}`}
              type="module"
            />
          </>
        )}
      </body>
    </html>
  )
  return `<!DOCTYPE html>\n${html}`
}
