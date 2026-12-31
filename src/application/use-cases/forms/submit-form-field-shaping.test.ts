/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formTimeQuestions } from '@/domain/models/app/forms/form-field-helpers'
import { applyFieldDefaults } from './submit-form-field-shaping'
import type { Form } from '@/domain/models/app/forms'

/** The engine clock at 22:30 UTC on the 24th, in a UTC instance whose table has no columns. */
const MOMENT = { now: new Date('2026-09-24T22:30:00.000Z'), zone: 'UTC', columns: {} }

/** A condition holding from two in the afternoon on. */
const late = (field: string) => ({ field, operator: 'gte', value: '14:00' })

describe('a default overlaid behind a time question', () => {
  const form = {
    name: 'stay',
    fields: [
      { kind: 'table-field', column: 'arrival' },
      { kind: 'standalone', name: 'slot', inputType: 'time' },
      { kind: 'standalone', name: 'note', inputType: 'short-text' },
      {
        kind: 'standalone',
        name: 'late_by_arrival',
        inputType: 'short-text',
        defaultValue: 'yes',
        visibleWhen: late('arrival'),
      },
      {
        kind: 'standalone',
        name: 'late_by_slot',
        inputType: 'short-text',
        defaultValue: 'yes',
        visibleWhen: late('slot'),
      },
      {
        kind: 'standalone',
        name: 'late_by_note',
        inputType: 'short-text',
        defaultValue: 'yes',
        visibleWhen: late('note'),
      },
    ],
    submitTo: { table: 'stays' },
  } as unknown as Form
  const clocks = formTimeQuestions(form, [
    { name: 'stays', fields: [{ name: 'arrival', type: 'time' }] },
  ])

  test('is overlaid when a table field over a time column shows its field', () => {
    expect(
      applyFieldDefaults({ arrival: '14:30' }, form, { query: {}, clocks, moment: MOMENT })
    ).toEqual({
      arrival: '14:30',
      late_by_arrival: 'yes',
    })
    expect(
      applyFieldDefaults({ arrival: '09:30' }, form, { query: {}, clocks, moment: MOMENT })
    ).toEqual({
      arrival: '09:30',
    })
  })

  test('is overlaid when a standalone time shows its field', () => {
    expect(
      applyFieldDefaults({ slot: '16:00' }, form, { query: {}, clocks, moment: MOMENT })
    ).toEqual({
      slot: '16:00',
      late_by_slot: 'yes',
    })
  })

  test('is not overlaid on a text answer shaped like a time', () => {
    expect(
      applyFieldDefaults({ note: '14:30' }, form, { query: {}, clocks, moment: MOMENT })
    ).toEqual({
      note: '14:30',
    })
  })
})

describe('a $now default taken at submit time', () => {
  const form = {
    name: 'file-note',
    fields: [
      { kind: 'table-field', column: 'noted_on', defaultValue: '$now', hidden: true },
      { kind: 'table-field', column: 'noted_at', defaultValue: '$now', hidden: true },
      { kind: 'table-field', column: 'logged', defaultValue: '$now', hidden: true },
      { kind: 'standalone', name: 'stamp', inputType: 'short-text', defaultValue: '$now' },
    ],
    submitTo: { table: 'visit_notes' },
  } as unknown as Form
  const auckland = {
    now: new Date('2026-09-24T22:30:00.000Z'),
    zone: 'Pacific/Auckland',
    columns: {
      noted_on: { type: 'date' },
      noted_at: { type: 'date', includeTime: true },
      logged: { type: 'datetime' },
    },
  }

  test('reads the engine clock, and a date column takes its day in the instance zone', () => {
    expect(applyFieldDefaults({}, form, { query: {}, clocks: [], moment: auckland })).toEqual({
      noted_on: '2026-09-25',
      noted_at: '2026-09-25',
      logged: '2026-09-24T22:30:00.000Z',
      stamp: '2026-09-24T22:30:00.000Z',
    })
  })

  test("a date column's own timeZone wins over the instance zone", () => {
    const columns = { ...auckland.columns, noted_on: { type: 'date', timeZone: 'UTC' } }
    expect(
      applyFieldDefaults({}, form, { query: {}, clocks: [], moment: { ...auckland, columns } })
    ).toMatchObject({ noted_on: '2026-09-24', noted_at: '2026-09-25' })
  })
})
