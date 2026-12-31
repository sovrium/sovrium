/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormAppointments } from './form-appointment-validation'

type Forms = Parameters<typeof validateFormAppointments>[0]
type Tables = Parameters<typeof validateFormAppointments>[1]

const bookings: Tables[number] = {
  name: 'bookings',
  fields: [
    { name: 'visitor_name', type: 'single-line-text', required: true },
    { name: 'email', type: 'email', required: true },
    { name: 'starts_at', type: 'datetime' },
    { name: 'ends_at', type: 'datetime' },
    { name: 'seat', type: 'integer' },
    { name: 'status', type: 'single-select', options: ['confirmed', 'cancelled'] },
    { name: 'visitor_timezone', type: 'single-line-text' },
  ],
  unique: [{ fields: ['starts_at', 'seat'] }],
}

const slot = {
  kind: 'appointment',
  name: 'slot',
  bind: {
    start: 'starts_at',
    end: 'ends_at',
    seat: 'seat',
    status: 'status',
    timezone: 'visitor_timezone',
  },
  email: 'email',
  duration: '30m',
  bufferAfter: '15m',
  weeklyHours: { monday: [{ from: '09:00', to: '12:00' }] },
}

const formWith = (changes: object = {}, extra: object = {}): Forms => [
  {
    name: 'consultation',
    submitTo: { table: 'bookings' },
    fields: [
      { kind: 'table-field', column: 'visitor_name', required: true },
      { kind: 'table-field', column: 'email', required: true },
      { ...slot, ...changes },
    ],
    ...extra,
  },
]

const bind = (changes: object) => formWith({ bind: { ...slot.bind, ...changes } })

const where = "Form 'consultation': appointment question 'slot'"

describe('validateFormAppointments', () => {
  test('accepts a question bound to the right fields, over a seat index', () => {
    expect(validateFormAppointments(formWith(), [bookings])).toBeUndefined()
  })

  test('refuses a question without a table to write into', () => {
    const [form] = formWith()
    expect(validateFormAppointments([{ ...form!, submitTo: {} }], [bookings])).toBe(
      `${where} needs submitTo.table to write the booking into`
    )
  })

  test('refuses a bound field the table does not have, or of the wrong type', () => {
    expect(validateFormAppointments(bind({ start: 'begins' }), [bookings])).toBe(
      `${where} binds start to 'begins', which is not a field of 'bookings'`
    )
    expect(validateFormAppointments(bind({ end: 'visitor_name' }), [bookings])).toBe(
      `${where} binds end to 'visitor_name', a single-line-text field; start and end need datetime fields`
    )
    expect(validateFormAppointments(bind({ seat: 'visitor_name' }), [bookings])).toBe(
      `${where} binds seat to 'visitor_name', a single-line-text field; seat needs an integer field`
    )
    expect(validateFormAppointments(bind({ status: 'visitor_name' }), [bookings])).toBe(
      `${where} binds status to 'visitor_name', which needs to be a single-select field offering confirmed and cancelled`
    )
    expect(validateFormAppointments(bind({ timezone: 'seat' }), [bookings])).toBe(
      `${where} binds timezone to 'seat', a integer field; timezone needs a single-line-text field`
    )
  })

  test('refuses a table without the unique start and seat constraint', () => {
    const { unique: _unique, ...withoutUnique } = bookings
    expect(validateFormAppointments(formWith(), [withoutUnique])).toBe(
      `${where} needs 'bookings' to declare unique: [{ fields: [starts_at, seat] }], so that one place is never given twice`
    )
  })

  test('refuses a confirmation sent to a question that is not a required email', () => {
    expect(validateFormAppointments(formWith({ email: 'visitor_name' }), [bookings])).toBe(
      `${where} sends its confirmation to 'visitor_name', which is not a required email question of this form`
    )
  })

  test('refuses an interval shorter than the slot and its buffers, and a host never open', () => {
    expect(validateFormAppointments(formWith({ interval: '30m' }), [bookings])).toBe(
      `${where} sets interval 30m, shorter than its duration and buffers (45m), so slots would overlap`
    )
    expect(
      validateFormAppointments(formWith({ duration: '1h', interval: '45m' }), [bookings])
    ).toBe(
      `${where} sets interval 45m, shorter than its duration and buffers (75m), so slots would overlap`
    )
    expect(validateFormAppointments(formWith({ weeklyHours: { monday: [] } }), [bookings])).toBe(
      `${where} offers no slot: neither weeklyHours nor dateOverrides has a stretch`
    )
    expect(
      validateFormAppointments(
        formWith({
          weeklyHours: {},
          dateOverrides: [{ date: '2026-12-24', hours: [{ from: '09:00', to: '10:00' }] }],
        }),
        [bookings]
      )
    ).toBeUndefined()
  })

  test('refuses the keys a booking does not take, a mapping onto it, and a second one', () => {
    expect(validateFormAppointments(formWith({ placeholder: 'Pick' }), [bookings])).toBe(
      `${where} sets placeholder, which an appointment question does not take`
    )
    expect(validateFormAppointments(formWith({ required: false }), [bookings])).toBe(
      `${where} sets required: false, which an appointment question does not take`
    )
    expect(
      validateFormAppointments(
        formWith({}, { submitTo: { table: 'bookings', mapping: { slot: 'starts_at' } } }),
        [bookings]
      )
    ).toBe(`${where} is written through bind; remove it from submitTo.mapping`)
    const [form] = formWith()
    expect(
      validateFormAppointments(
        [{ ...form!, fields: [...form!.fields!, { ...slot, name: 'second' }] }],
        [bookings]
      )
    ).toBe(
      "Form 'consultation' has two appointment questions, 'slot' and 'second'; a form books one slot"
    )
  })

  test('refuses a question or a mapping on a column the booking writes, and an edit link beside it', () => {
    const [form] = formWith()
    const asked = {
      ...form!,
      fields: [...form!.fields!, { kind: 'table-field', column: 'starts_at' }],
    }
    expect(validateFormAppointments([asked], [bookings])).toBe(
      "Form 'consultation': question 'starts_at' asks the column 'starts_at', which appointment question 'slot' writes; remove the question"
    )
    expect(
      validateFormAppointments(
        formWith({}, { submitTo: { table: 'bookings', mapping: { visitor_name: 'seat' } } }),
        [bookings]
      )
    ).toBe(
      "Form 'consultation': submitTo.mapping writes 'visitor_name' into 'seat', which appointment question 'slot' writes; remove that entry"
    )
    expect(
      validateFormAppointments(formWith({}, { editAfterSubmit: { window: '24h' } }), [bookings])
    ).toBe(
      "Form 'consultation': appointment question 'slot' cannot sit in a form with editAfterSubmit; a booking is changed from its own private link"
    )
  })
})
