/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { CssLengthSchema } from '../../../../../css-length'
import { SharedFilterPublisherSchema } from '../../../data-source-publishers'
import { responsiveValue } from '../../../responsive'
import { coreFields } from '../../modules/core'
import { dataBoundFields } from '../../modules/data-bound'
import { i18nFields } from '../../modules/i18n'
import { responsiveFields } from '../../modules/responsive'
import { visibilityFields } from '../../modules/visibility'
import { CalendarViewSchema, CalendarEventConfigSchema, CalendarInteractionSchema } from './schema'

export const CalendarTypeLiteral = Schema.Literal('event-calendar')

export const calendarFields = {
  ...coreFields,
  ...responsiveFields,
  ...visibilityFields,
  ...i18nFields,
  ...dataBoundFields,
  dateField: Schema.optional(
    Schema.String.annotate({ description: 'Date/datetime field for calendar event position' })
  ),
  endDateField: Schema.optional(
    Schema.String.annotate({ description: 'End date field for multi-day calendar events' })
  ),
  /**
   * A checkbox field saying an event lasts the whole day.
   *
   * A table mirrored from another calendar stores every event as a start and
   * an end with a time, and says separately whether it lasts all day: no
   * single rule could read that off the times, so the table names the field.
   * A record whose checkbox is ticked is drawn in the all-day row, from the
   * start's day to the end's day (an end at midnight is not a day of its own);
   * an unticked one keeps its time. A `date` dateField is all-day already.
   */
  allDayField: Schema.optional(
    Schema.String.annotate({
      description:
        'A checkbox field that draws a ticked event in the all-day row, from its start day to its end day.',
      examples: ['all_day'],
    })
  ),
  defaultView: Schema.optional(CalendarViewSchema),
  labelField: Schema.optional(
    Schema.String.annotate({ description: 'Field to use as event label on calendar' })
  ),
  /**
   * Field whose values colour each event.
   *
   * A calendar DERIVES a colour for a value whose option declares none, by
   * hashing the value onto a fixed fallback palette. A grid's `rowColorField`
   * does not — it fills only from a declared option colour. Both behaviours are
   * deliberate (a surface that painted before the option-colour amendment keeps
   * painting; one that never did does not start), and the difference is stated
   * here so an author naming one column on both surfaces, and getting colour in
   * one and not the other, has something to explain it.
   *
   * Two consequences of the hash worth knowing: the colour is a function of the
   * VALUE and not of the record set, so it is stable as rows come and go; and
   * distinct values can collide on one entry, so N values do not guarantee N
   * tones.
   */
  colorField: Schema.optional(
    Schema.String.annotate({
      description:
        'Field whose values colour each event. A value whose option declares no colour is given one from a fixed fallback palette, hashed from the value, unlike a table’s rowColorField, which fills only from declared option colours. The hash is stable per value and distinct values may collide.',
      examples: ['status', 'priority'],
    })
  ),
  maxEventsPerDay: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'Deprecated, refused from 0.52: remove it. The most events a month-view day shows before "+N more" counts the rest.',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),
  calendarEvent: Schema.optional(CalendarEventConfigSchema),
  calendarInteraction: Schema.optional(CalendarInteractionSchema),
  /**
   * The least height a day cell of the month view takes, per breakpoint if
   * needed. Every cell of a row grows to its busiest day either way; this sets
   * the floor, so a quiet month still reads as a grid rather than a strip —
   * and a phone can take a lower floor than a desktop.
   */
  dayMinHeight: Schema.optional(
    responsiveValue(
      CssLengthSchema.annotate({ description: 'A height in px or rem' }),
      'The least height of a day cell in the month view'
    )
  ),
  /**
   * Publish the event the reader selects on a shared-filter channel: its
   * record id. Clicking an event selects it, beside its own click action;
   * clicking it again clears the selection. The key `tree` and `graph` carry.
   */
  publishes: Schema.optional(SharedFilterPublisherSchema),
} as const

// Re-export all sub-schemas
