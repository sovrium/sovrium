/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DateTime, Option, Schema } from 'effect'
import { formQuestionClassName } from '../classes'
import { commonFieldProps, FormQuestionWidthSchema } from '../form-field-props'
import { AppointmentBusyTimesSchema } from './appointment-busy-times'

/**
 * Appointment field — the visitor picks a time from the host's availability.
 *
 * The form stays a form: its other questions (a name, an email, a reason)
 * are asked beside the slot picker, its anti-spam, access and opening rules
 * apply, and a submission writes one row of `submitTo.table`. What the
 * question adds is the slot: offered from `weeklyHours` and `dateOverrides`
 * in the host's `timezone`, laid end to end every `interval`, between
 * `minimumNotice` from now and `horizon` ahead, `capacity` visitors each.
 * A slot is claimed by writing the row with a `seat` from 1 to `capacity`
 * under the table's unique `(start, seat)` index, so two visitors asking for
 * the last place are settled by the database: exactly one row is written.
 */

/** A duration as a whole number of minutes, hours or days: `30m`, `4h`, `60d`. */
const DURATION = /^(\d{1,5})(m|h|d)$/

/** The minutes a duration names. */
export const appointmentDurationMinutes = (value: string): number => {
  const match = DURATION.exec(value)
  if (match === null) return Number.NaN
  const amount = Number(match[1])
  return match[2] === 'm' ? amount : match[2] === 'h' ? amount * 60 : amount * 1440
}

/** A duration string bounded in minutes, optionally on a five-minute mark. */
const durationOf = (
  description: string,
  bounds: { readonly min: number; readonly max: number; readonly fiveMinuteMarks: boolean },
  examples: readonly string[]
) =>
  Schema.String.pipe(
    Schema.annotate({ description, examples: [...examples] }),
    Schema.check(
      Schema.makeFilter<string>(
        (value) => {
          const minutes = appointmentDurationMinutes(value)
          if (Number.isNaN(minutes))
            return `A duration is a whole number followed by m (minutes), h (hours) or d (days), such as "30m"; got ${JSON.stringify(value)}`
          if (minutes < bounds.min || minutes > bounds.max)
            return `${JSON.stringify(value)} is outside ${bounds.min} to ${bounds.max} minutes`
          if (bounds.fiveMinuteMarks && minutes % 5 !== 0)
            return `${JSON.stringify(value)} is not a whole number of five minutes`
          return true
        },
        { toJsonSchema: () => ({ pattern: DURATION.source }) }
      )
    )
  )

/** A wall-clock time on a five-minute mark; `24:00` ends a day. */
const CLOCK = /^(?:([01]\d|2[0-3]):([0-5][05])|24:00)$/

/** The minutes since midnight a `HH:MM` names. */
const clockMinutes = (value: string): number => {
  const [hours, minutes] = value.split(':')
  return Number(hours) * 60 + Number(minutes)
}

/** One stretch of time the host is available, in the host's time zone. */
export const AppointmentWindowSchema = Schema.Struct({
  from: Schema.String.pipe(
    Schema.annotate({
      description:
        'When the stretch starts, as HH:MM in the host’s time zone, on a five-minute mark.',
      examples: ['09:00'],
    }),
    Schema.check(Schema.isPattern(CLOCK))
  ),
  to: Schema.String.pipe(
    Schema.annotate({
      description:
        'When the stretch ends, as HH:MM in the host’s time zone, on a five-minute mark; 24:00 is midnight at its end. No slot ends after it.',
      examples: ['12:30'],
    }),
    Schema.check(Schema.isPattern(CLOCK))
  ),
}).annotate({
  identifier: 'AppointmentWindow',
  title: 'Appointment Window',
  description: 'A stretch of one day in which slots may start and end.',
})

/** The stretches of one day: at most six, each starting before it ends, none overlapping. */
const AppointmentDayHoursSchema = Schema.Array(AppointmentWindowSchema).pipe(
  Schema.annotate({
    description:
      'The stretches of this day, at most six, each ending after it starts, none overlapping another. An empty list means no slot that day.',
  }),
  Schema.check(
    Schema.isMaxLength(6),
    Schema.makeFilter((windows) => {
      const spans = windows
        .map((window) => [clockMinutes(window.from), clockMinutes(window.to)] as const)
        .toSorted((left, right) => left[0] - right[0])
      const backwards = spans.find(([from, to]) => to <= from)
      if (backwards !== undefined) return 'A stretch must end after it starts'
      const overlapping = spans.some((span, index) => index > 0 && span[0] < spans[index - 1]![1])
      return overlapping ? 'Two stretches of one day overlap' : true
    })
  )
)

/** The host's week: stretches per weekday, in the host's time zone. */
export const AppointmentWeeklyHoursSchema = Schema.Struct({
  monday: Schema.optional(AppointmentDayHoursSchema),
  tuesday: Schema.optional(AppointmentDayHoursSchema),
  wednesday: Schema.optional(AppointmentDayHoursSchema),
  thursday: Schema.optional(AppointmentDayHoursSchema),
  friday: Schema.optional(AppointmentDayHoursSchema),
  saturday: Schema.optional(AppointmentDayHoursSchema),
  sunday: Schema.optional(AppointmentDayHoursSchema),
}).annotate({
  identifier: 'AppointmentWeeklyHours',
  title: 'Appointment Weekly Hours',
  description:
    'When the host is available on each day of the week, in the host’s time zone. A day left out has no slot.',
})

/** A date whose stretches replace its weekday's. */
export const AppointmentDateOverrideSchema = Schema.Struct({
  date: Schema.String.pipe(
    Schema.annotate({
      description: 'The date, YYYY-MM-DD, in the host’s time zone.',
      examples: ['2026-12-24'],
    }),
    Schema.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/))
  ),
  hours: AppointmentDayHoursSchema,
}).annotate({
  identifier: 'AppointmentDateOverride',
  title: 'Appointment Date Override',
  description:
    'The stretches of one date, replacing its weekday’s: a shorter day, an extra one, or an empty list for a day off.',
})

/** The columns of `submitTo.table` a booking is written into. */
export const AppointmentBindSchema = Schema.Struct({
  start: Schema.String.pipe(
    Schema.annotate({
      description: 'The datetime field receiving the slot’s start.',
      examples: ['starts_at'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  end: Schema.String.pipe(
    Schema.annotate({
      description: 'The datetime field receiving the slot’s end.',
      examples: ['ends_at'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  seat: Schema.String.pipe(
    Schema.annotate({
      description:
        'The integer field receiving the place taken in the slot, from 1 to capacity, emptied when the booking is cancelled. The table must declare a unique constraint over the start field and this one.',
      examples: ['seat'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  status: Schema.String.pipe(
    Schema.annotate({
      description:
        'The single-select field receiving confirmed, or cancelled once the visitor cancels; both must be among its options.',
      examples: ['status'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  timezone: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'A text field receiving the time zone the visitor booked in, which the emails use. Left out, the emails use the host’s time zone.',
        examples: ['visitor_timezone'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
}).annotate({
  identifier: 'AppointmentBind',
  title: 'Appointment Columns',
  description: 'The fields of the form’s table a booking is written into.',
})

/** What the visitor may do with the private link the confirmation carries. */
export const AppointmentManageSchema = Schema.Struct({
  cancel: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Let the visitor cancel from the link (default: true).',
    })
  ),
  reschedule: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Let the visitor move the booking to another free slot (default: true).',
    })
  ),
  until: Schema.optional(
    durationOf(
      'How long before the start the link stops working (default: 0m, the start itself).',
      { min: 0, max: 43_200, fiveMinuteMarks: false },
      ['24h']
    )
  ),
}).annotate({
  identifier: 'AppointmentManage',
  title: 'Appointment Manage Link',
  description:
    'The private link mailed with the confirmation: whether it cancels, moves, and until when.',
})

/** An IANA time zone the runtime knows. */
const TimeZoneNameSchema = Schema.String.pipe(
  Schema.annotate({
    description: 'The host’s time zone, an IANA name such as Europe/Paris or America/New_York.',
    examples: ['Europe/Paris'],
  }),
  Schema.check(
    Schema.makeFilter<string>(
      (zone) =>
        Option.isSome(DateTime.zoneMakeNamed(zone)) ||
        `${JSON.stringify(zone)} is not a time zone; write an IANA name such as Europe/Paris`
    )
  )
)

export const AppointmentFieldSchema = Schema.Struct({
  kind: Schema.Literal('appointment').annotate({
    description: 'Which kind of field this is. It decides which of the other keys apply.',
  }),
  name: Schema.String.annotate({
    description:
      'Identifier for this field within the form; it is the key the answer is stored and reported under.',
  }).pipe(Schema.check(Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_-]*$/))),
  bind: AppointmentBindSchema,
  email: Schema.String.pipe(
    Schema.annotate({
      description:
        'The required email question of this form whose answer receives the confirmation and the private link.',
      examples: ['email'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  timezone: TimeZoneNameSchema,
  duration: durationOf(
    'How long one slot lasts, from 5m to 12h, on a five-minute mark.',
    { min: 5, max: 720, fiveMinuteMarks: true },
    ['30m', '1h']
  ),
  interval: Schema.optional(
    durationOf(
      'The time from one slot’s start to the next one’s, from the duration plus both buffers up to 24h, on a five-minute mark (default: the duration plus both buffers). Slots never overlap.',
      { min: 5, max: 1440, fiveMinuteMarks: true },
      ['45m']
    )
  ),
  bufferBefore: Schema.optional(
    durationOf(
      'Free time kept before each slot, up to 4h, on a five-minute mark (default: 0m).',
      { min: 0, max: 240, fiveMinuteMarks: true },
      ['10m']
    )
  ),
  bufferAfter: Schema.optional(
    durationOf(
      'Free time kept after each slot, up to 4h, on a five-minute mark (default: 0m).',
      { min: 0, max: 240, fiveMinuteMarks: true },
      ['15m']
    )
  ),
  minimumNotice: Schema.optional(
    durationOf(
      'How soon a slot may start after the visitor books it, up to 90d (default: 4h).',
      { min: 0, max: 129_600, fiveMinuteMarks: false },
      ['4h', '2d']
    )
  ),
  horizon: Schema.optional(
    durationOf(
      'How far ahead slots are offered, from 1d to 365d (default: 60d).',
      { min: 1440, max: 525_600, fiveMinuteMarks: false },
      ['60d']
    )
  ),
  capacity: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'How many visitors one slot takes, from 1 to 50 (default: 1). A slot is offered while a place is free.',
      }),
      Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 50 }))
    )
  ),
  weeklyHours: AppointmentWeeklyHoursSchema,
  dateOverrides: Schema.optional(
    Schema.Array(AppointmentDateOverrideSchema).pipe(
      Schema.annotate({
        description: 'Dates whose stretches replace their weekday’s, at most 366, each date once.',
      }),
      Schema.check(
        Schema.isMaxLength(366),
        Schema.makeFilter((overrides) => {
          const dates = overrides.map((override) => override.date)
          return new Set(dates).size === dates.length || 'A date is overridden twice'
        })
      )
    )
  ),
  manage: Schema.optional(AppointmentManageSchema),
  busyTimes: Schema.optional(AppointmentBusyTimesSchema),
  /** How much of a row the question takes; questions share a row while their widths fit. */
  width: Schema.optional(FormQuestionWidthSchema),
  /** Classes on this question's wrapper. */
  className: formQuestionClassName,
  ...commonFieldProps,
}).annotate({
  identifier: 'AppointmentField',
  title: 'Appointment Field',
  description:
    'Lets the visitor pick a time slot from the host’s availability and books it into a row of the form’s table, with a private link to cancel or move it',
})

/** @public */
export type AppointmentField = Schema.Schema.Type<typeof AppointmentFieldSchema>
