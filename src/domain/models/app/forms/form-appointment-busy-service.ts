/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a read of a host's calendar for its busy times is judged by: the
 * window kept, the answers that are a calendar, why a read failed in the
 * words the server's log says, and the address a source may be read from.
 *
 * Pure. Nothing here ever holds a source's address beyond judging it, and
 * nothing it writes names one: a log line names the form, the question and
 * the source's `name` only.
 */

import { createHash } from 'node:crypto'
import { localDateOf, shiftDate, startOfLocalDate } from './form-appointment-slot-service'
import type { AppointmentRules } from './form-appointment-slot-service'
import type { BusyInterval } from '@/domain/kernel/format/icalendar-busy'

const MINUTE = 60_000
const DAY = 86_400_000

/** How long one read of a calendar may take, every hop and the body included. */
export const BUSY_READ_DEADLINE_MS = 5000

/** The most bytes of a calendar's answer read; past it the read fails and none of it is used. */
export const BUSY_READ_MAX_BYTES = 5 * 1024 * 1024

/** The answer's type of a calendar: these, or none. */
const CALENDAR_TYPES = new Set([
  'text/calendar',
  'text/plain',
  'application/ics',
  'application/octet-stream',
])

/** Why one read of a calendar failed. */
export type BusySourceFailure =
  | { readonly kind: 'timed-out' }
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'answered'; readonly status: number }
  | { readonly kind: 'not-a-calendar-type' }
  | { readonly kind: 'not-a-calendar' }
  | { readonly kind: 'too-large' }
  | { readonly kind: 'too-many-events' }
  | { readonly kind: 'too-many-dates' }
  | { readonly kind: 'too-many-busy-times' }
  | { readonly kind: 'address-refused' }
  | { readonly kind: 'variable-empty' }

/** A calendar's busy times, or why they could not be read. */
export type BusySourceRead =
  | {
      readonly ok: true
      readonly intervals: readonly BusyInterval[]
      /** Repeating events read once. */
      readonly unreadRules: number
      /** Events whose times could not be read, left out. */
      readonly malformed: number
    }
  | { readonly ok: false; readonly failure: BusySourceFailure }

/** A failure's words in the server's log line. */
export const busyFailureWords = (failure: BusySourceFailure): string => {
  if (failure.kind === 'answered') return `answered ${String(failure.status)}`
  return {
    'timed-out': 'timed out',
    unreachable: 'unreachable',
    'not-a-calendar-type': 'not a calendar type',
    'not-a-calendar': 'not a calendar',
    'too-large': 'larger than 5 MiB',
    'too-many-events': 'more than 20000 events',
    'too-many-dates': 'too many dates to read',
    'too-many-busy-times': 'too many busy times to expand',
    'address-refused': 'address refused',
    'variable-empty': 'its variable is empty',
  }[failure.kind]
}

/** Whether an answer's `Content-Type` is a calendar's, parameters aside; none is. */
export const isCalendarType = (contentType: string | null | undefined): boolean => {
  if (contentType === null || contentType === undefined || contentType.trim() === '') return true
  return CALENDAR_TYPES.has(contentType.split(';')[0]!.trim().toLowerCase())
}

/** Whether a body's first non-blank line opens a calendar. */
export const opensACalendar = (body: string): boolean =>
  /^\s*BEGIN:VCALENDAR\s*$/i.test(
    body
      .replace(/^\uFEFF/, '')
      .split(/\r\n|\n|\r/)
      .find((line) => line.trim() !== '') ?? ''
  )

/**
 * The instants a read keeps: from the start of yesterday in the host's zone
 * to the horizon and one more day, measured from the app's clock.
 */
export const busyWindowOf = (rules: AppointmentRules, now: number) => ({
  from: startOfLocalDate(shiftDate(localDateOf(now, rules.zone), -1), rules.zone),
  to: now + rules.horizonMs + DAY,
})

/**
 * How long a copy of a calendar's busy times is used before it is read again:
 * the engine's period, no longer the config's.
 */
export const BUSY_TIMES_REFRESH_MS = 5 * MINUTE

/**
 * The one choice a page draws for an appointment question whose calendars
 * cannot be read: the page says the free times could not be loaded, and
 * offers none.
 */
export const DRAWN_SLOTS_UNAVAILABLE = { value: '', label: 'unavailable' } as const

/** Where a log line or a cache entry says a source belongs. */
export interface BusySourceLabel {
  readonly form: string
  readonly question: string
  readonly source: string
}

/**
 * The one key a source's copy is kept under: the form, the question, the
 * source's name and the SHA-256 of the address it was read from, so a reload
 * pointing a source at another calendar starts a fresh copy. The digest is a
 * key only, never printed.
 */
export const busySourceKey = (label: BusySourceLabel, address: string): string =>
  JSON.stringify([
    label.form,
    label.question,
    label.source,
    createHash('sha256').update(address).digest('hex'),
  ])

const head = (label: BusySourceLabel): string =>
  `[booking] Form '${label.form}', appointment question '${label.question}': busy times from '${label.source}'`

/** What the question does while a source cannot be read. */
export type BusyConsequence =
  | { readonly kind: 'closed' }
  | { readonly kind: 'ignored' }
  | { readonly kind: 'copy'; readonly minutes: number }

const consequenceWords = (consequence: BusyConsequence): string => {
  if (consequence.kind === 'closed') return 'no time is offered until it is read'
  if (consequence.kind === 'ignored') return 'its busy times are ignored'
  return `using the copy read ${String(consequence.minutes)} minutes ago`
}

/** The line a failed read prints: the form, the question, the source's name and why, never the address. */
export const busyFailureLine = (
  label: BusySourceLabel,
  failure: BusySourceFailure,
  consequence: BusyConsequence
): string =>
  `${head(label)} could not be read (${busyFailureWords(failure)}); ${consequenceWords(consequence)}.`

/**
 * The line a read prints once a source is read again, or when it read
 * repeating events once or left events out: never a failure, the operator is
 * told.
 */
export const busyReadLine = (
  label: BusySourceLabel,
  read: { readonly recovered: boolean; readonly unreadRules: number; readonly malformed?: number }
): string => {
  const words = read.recovered ? 'are read again' : 'are read'
  const once =
    read.unreadRules > 0 ? `; ${String(read.unreadRules)} repeating events read once` : ''
  const left =
    (read.malformed ?? 0) > 0 ? `; ${String(read.malformed)} events could not be read` : ''
  return `${head(label)} ${words}${once}${left}.`
}

// ── Addresses ──────────────────────────────────────────────────────────────

/** Why an address is refused at start, in the words the refusal says. */
export type BusyAddressReason =
  | 'not an address'
  | 'not http, https or webcal'
  | 'a private network address'
  | 'this machine'
  | 'a link-local address'
  | 'it carries a user name or password'

/**
 * The address a source is read from: `webcal://` read as `https://`. Refused
 * when it is not a URL, not of the web, or carries a user name or password
 * (the guard judges its host after this).
 */
export const busyReadAddress = (
  value: string
):
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: BusyAddressReason } => {
  const parsed = URL.parse(value.trim())
  if (parsed === null) return { ok: false, reason: 'not an address' }
  const protocol = parsed.protocol.toLowerCase()
  if (!['https:', 'http:', 'webcal:'].includes(protocol)) {
    return { ok: false, reason: 'not http, https or webcal' }
  }
  // Judged as it will be sent: `webcal:` is not a special scheme, so a user name hidden behind
  // backslashes appears only once the address reads as `https:`.
  const sent =
    protocol === 'webcal:' ? URL.parse(`https:${value.trim().slice('webcal:'.length)}`) : parsed
  if (sent === null) return { ok: false, reason: 'not an address' }
  if (
    sent.username !== '' ||
    sent.password !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    return { ok: false, reason: 'it carries a user name or password' }
  }
  return { ok: true, url: sent.href }
}

/**
 * Why the guarded egress did not send a read, from its refusal's message: a
 * name that does not resolve is unreachable; every other refusal is the
 * guard's.
 */
export const busyRefusalFailure = (message: string): BusySourceFailure =>
  message.includes('(unresolvable)') ? { kind: 'unreachable' } : { kind: 'address-refused' }

/** A host class the outbound guard refused, as the refusal says it. */
export const busyHostReason = (
  reason: 'private-host' | 'localhost' | 'link-local' | 'invalid-url' | 'unsupported-protocol'
): BusyAddressReason =>
  (
    ({
      'private-host': 'a private network address',
      localhost: 'this machine',
      'link-local': 'a link-local address',
      'invalid-url': 'not an address',
      'unsupported-protocol': 'not http, https or webcal',
    }) as const
  )[reason]

/** The refusal of a start whose source's variable holds an address that is not allowed. */
export const busyAddressRefusal = (
  label: BusySourceLabel,
  key: string,
  reason: BusyAddressReason
): string =>
  `Form '${label.form}': appointment question '${label.question}' reads busy source '${label.source}' from ${key}, an address that is not allowed (${reason}); use the https address your calendar gives for its secret or public iCal feed`

/** The refusal of a start whose source's variable is empty. */
export const busyEmptyRefusal = (label: BusySourceLabel, key: string): string =>
  `Form '${label.form}': appointment question '${label.question}' reads busy source '${label.source}' from ${key}, which is empty`

/** The variable a source's `url` names, when it is exactly one `$env.NAME`. */
export const busyVariableOf = (url: string): string | undefined =>
  /^\$env\.([A-Z][A-Z0-9_]*)$/.exec(url)?.[1]
