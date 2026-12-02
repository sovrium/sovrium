/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Option, type DateTime } from 'effect'
import {
  BookingRepository,
  type BookingColumns,
} from '@/application/ports/repositories/forms/booking-repository'
import { DRAWN_SLOTS_UNAVAILABLE } from '@/domain/models/app/forms/form-appointment-busy-service'
import {
  appointmentRulesOf,
  freeSlotsInWindow,
  localDateOf,
  MAX_SLOT_WINDOW_DATES,
  offeredSlotAt,
  shiftDate,
  slotView,
  windowReach,
  type AppointmentRules,
  type BusySpan,
  type SlotInstants,
  type SlotView,
} from '@/domain/models/app/forms/form-appointment-slot-service'
import { readBusyTimes } from './booking-busy-times-program'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { AppointmentField } from '@/domain/models/app/forms/fields/appointment'

/** The appointment question of a form, by its name when one is asked; none when it has none. */
export const appointmentQuestionOf = (
  form: Readonly<Form>,
  name?: string
): AppointmentField | undefined =>
  form.fields.find(
    (field): field is AppointmentField =>
      field.kind === 'appointment' && (name === undefined || field.name === name)
  )

/** The table and fields a question's bookings are written into. */
export const bookingColumnsOf = (
  form: Readonly<Form>,
  field: AppointmentField
): BookingColumns => ({
  table: form.submitTo.table ?? '',
  ...field.bind,
})

/** What one read of the free slots needs: the rules, the table, the window and the clock. */
export interface FreeSlotsRead {
  readonly rules: AppointmentRules
  readonly columns: BookingColumns
  readonly window: { readonly from: string; readonly to: string; readonly zone: DateTime.TimeZone }
  readonly now: number
  /** A booking being moved: its own row holds no place against the slots it may move to. */
  readonly ownRecordId?: string | undefined
  /** The host's busy times, read from her own calendars: a slot overlapping one is not offered. */
  readonly busy?: ReadonlyArray<BusySpan> | undefined
}

/**
 * The free slots of one window of dates, earliest first, written in the
 * window's zone: one read of the bookings table, restricted to the instants
 * the window spans with its buffers.
 */
export const readFreeSlots = (read: FreeSlotsRead) =>
  Effect.gen(function* () {
    const bookings = yield* BookingRepository
    const occupied = yield* bookings.occupiedBetween(
      read.columns,
      windowReach(read.rules, read.window)
    )
    const others = occupied.filter((row) => row.id !== read.ownRecordId)
    const facts = { occupied: others, now: read.now, busy: read.busy }
    return freeSlotsInWindow(read.rules, read.window, facts).map((slot): SlotView =>
      slotView(slot, read.window.zone)
    )
  }).pipe(Effect.withSpan('forms.read-free-slots', { attributes: { table: read.columns.table } }))

/**
 * The slot a submitted start names, re-derived from the rules as they are now
 * and the rows as they are now: none when it is not offered, whatever the
 * reason (off the grid, inside the notice, past the horizon, on a closed date,
 * or overlapping a live row).
 */
export const readOfferedSlot = (read: {
  readonly rules: AppointmentRules
  readonly columns: BookingColumns
  readonly start: number
  readonly now: number
  readonly ownRecordId?: string | undefined
  readonly busy?: ReadonlyArray<BusySpan> | undefined
}) =>
  Effect.gen(function* () {
    const bookings = yield* BookingRepository
    const { rules } = read
    const reach = {
      from: read.start - rules.bufferBeforeMs - rules.durationMs - rules.bufferAfterMs,
      to: read.start + rules.durationMs + rules.bufferAfterMs + rules.bufferBeforeMs,
    }
    const occupied = yield* bookings.occupiedBetween(read.columns, reach)
    const others = occupied.filter((row) => row.id !== read.ownRecordId)
    return offeredSlotAt(rules, read.start, {
      occupied: others,
      now: read.now,
      busy: read.busy,
    }) satisfies SlotInstants | undefined
  }).pipe(Effect.withSpan('forms.read-offered-slot', { attributes: { table: read.columns.table } }))

/** The most slots a page draws for a browser without script. */
export const MAX_DRAWN_SLOTS = 100

/** The windows of 31 dates a page reads, from today, looking for the next free slots. */
export const MAX_DRAWN_WINDOWS = 3

/**
 * The next free slots of a form's appointment question, at most
 * {@link MAX_DRAWN_SLOTS}, in the host's zone: the radio buttons a page draws
 * for a browser without script, as the form's choices under the question's
 * name. Each choice's value is the slot's start; its label carries the slot's
 * date, time and offset, which the page writes as words. One read per window
 * of 31 dates, from today, at most three windows and never past the horizon.
 * While a calendar of the host cannot be read (under `whenUnavailable:
 * close`), the one choice {@link DRAWN_SLOTS_UNAVAILABLE} says so instead.
 */
export const readDrawnSlots = (form: Readonly<Form>, now: number, env: App['env']) =>
  Effect.gen(function* () {
    const field = appointmentQuestionOf(form)
    const rules = field === undefined ? undefined : appointmentRulesOf(field)
    if (field === undefined || rules === undefined) return {}
    const columns = bookingColumnsOf(form, field)
    // A calendar that cannot be read: the page says the free times could not be loaded, and the
    // store has already logged the source and its reason.
    // effect-swallow: an unavailable calendar is an answer here, the failed-read sentence.
    const read = yield* Effect.option(readBusyTimes({ formName: form.name, field, env }, 'view'))
    if (Option.isNone(read)) return { [field.name]: [DRAWN_SLOTS_UNAVAILABLE] }
    const busy = read.value
    const today = localDateOf(now, rules.zone)
    // Three windows of 31 dates at most: past them, the page says no time is free soon.
    const windows = Math.min(
      MAX_DRAWN_WINDOWS,
      Math.ceil(rules.horizonMs / 86_400_000 / MAX_SLOT_WINDOW_DATES) + 1
    )
    const drawn = yield* Effect.reduce(
      Array.from({ length: windows }, (_, index) => index),
      (): ReadonlyArray<SlotView> => [],
      (found: ReadonlyArray<SlotView>, index: number) => {
        if (found.length >= MAX_DRAWN_SLOTS) return Effect.succeed(found)
        const from = shiftDate(today, index * MAX_SLOT_WINDOW_DATES)
        const to = shiftDate(from, MAX_SLOT_WINDOW_DATES - 1)
        return Effect.map(
          readFreeSlots({ rules, columns, window: { from, to, zone: rules.zone }, now, busy }),
          (slots): ReadonlyArray<SlotView> => [...found, ...slots]
        )
      }
    )
    return {
      [field.name]: drawn.slice(0, MAX_DRAWN_SLOTS).map((slot) => ({
        value: slot.start,
        label: JSON.stringify({
          date: slot.date,
          time: slot.time,
          offset: slot.offset,
          end: slot.end,
        }),
      })),
    }
  }).pipe(Effect.withSpan('forms.read-drawn-slots', { attributes: { form: form.name } }))
