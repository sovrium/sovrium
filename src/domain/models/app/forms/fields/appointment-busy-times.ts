/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The host's own calendars an appointment question reads busy times from.
 *
 * Each source is an iCalendar feed address held in an environment variable:
 * the address is a key to the calendar, so it is read on the server only and
 * never written in the config. Only when each event starts and ends is kept;
 * a slot overlapping a busy time, with its buffers, is not offered. Each
 * calendar is read again every five minutes and when a visitor confirms a
 * time; the period is the engine's, not the config's.
 */

/** One calendar whose busy times hide slots. */
export const AppointmentBusySourceSchema = Schema.Struct({
  name: Schema.String.pipe(
    Schema.annotate({
      description:
        'A short name for this calendar, unique within the question: lower-case letters, digits and hyphens, starting with a letter, at most 40 characters. It is the only thing about the calendar a log line or an error names.',
      examples: ['work', 'personal'],
    }),
    Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/))
  ),
  url: Schema.String.pipe(
    Schema.annotate({
      description:
        'The calendar’s iCal feed address, written as exactly one $env.NAME reference to a variable declared under env, since the address is a secret. An https, http or webcal address of a public host.',
      examples: ['$env.HOST_WORK_CALENDAR'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).annotate({
  identifier: 'AppointmentBusySource',
  title: 'Appointment Busy Source',
  description: 'One calendar of the host, read from its iCal feed address.',
})

/** Where an appointment question reads the host's busy times, and how fresh they must be. */
export const AppointmentBusyTimesSchema = Schema.Struct({
  sources: Schema.Array(AppointmentBusySourceSchema).pipe(
    Schema.annotate({
      description:
        'The host’s calendars, from one to five. A busy time in any of them hides the slots it overlaps.',
    }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(5))
  ),
  whenUnavailable: Schema.optional(
    Schema.Literals(['close', 'open']).annotate({
      description:
        'What the question does while a calendar cannot be read and no recent copy of it is kept: close offers no time until it is read (the default); open ignores that calendar’s busy times.',
    })
  ),
}).annotate({
  identifier: 'AppointmentBusyTimes',
  title: 'Appointment Busy Times',
  description:
    'The host’s own calendars, read from their iCal feeds, whose busy times are not offered as slots.',
})

/** @public */
export type AppointmentBusyTimes = Schema.Schema.Type<typeof AppointmentBusyTimesSchema>
