/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { chosenEndingOf, endingOfAddress, successOfEnding } from './form-endings-service'
import { formTimeQuestions } from './form-field-helpers'
import type { Form } from './form'

const form = {
  fields: [
    { kind: 'table-field', column: 'score' },
    { kind: 'calculation', name: 'overall', formula: '{{score}}' },
  ],
  onSuccess: { type: 'message', message: 'Thanks.' },
  endings: [
    {
      when: { field: 'overall', operator: 'lte', value: 2 },
      onSuccess: { type: 'message', message: 'Sorry.' },
    },
    {
      when: { field: 'score', operator: 'gte', value: 4 },
      onSuccess: { type: 'message', message: 'Great.' },
    },
  ],
} as unknown as Form

describe('chosenEndingOf', () => {
  test('the first ending whose condition holds, a calculation included', () => {
    expect(chosenEndingOf(form, { score: 1, overall: 1.5 }, [])).toBe(1)
    expect(chosenEndingOf(form, { score: 5, overall: 5 }, [])).toBe(2)
  })

  test('none when no condition holds, or the form has no endings', () => {
    expect(chosenEndingOf(form, { score: 3, overall: 3 }, [])).toBeUndefined()
    expect(chosenEndingOf({ ...form, endings: undefined }, { score: 1 }, [])).toBeUndefined()
  })
})

describe('successOfEnding', () => {
  test("an ending's success, else the form's own", () => {
    expect(successOfEnding(form, 2)).toEqual({ type: 'message', message: 'Great.' })
    expect(successOfEnding(form, undefined)).toEqual({ type: 'message', message: 'Thanks.' })
    expect(successOfEnding(form, 9)).toEqual({ type: 'message', message: 'Thanks.' })
  })
})

describe('endingOfAddress', () => {
  test('a position the form has, nothing else', () => {
    expect(endingOfAddress(form, '1')).toBe(1)
    expect(endingOfAddress(form, '3')).toBeUndefined()
    expect(endingOfAddress(form, '0')).toBeUndefined()
    expect(endingOfAddress(form, '1e1')).toBeUndefined()
    expect(endingOfAddress(form, undefined)).toBeUndefined()
  })
})

/** An ending shown when `field` is two in the afternoon or later. */
const ending = (field: string) => ({
  when: { field, operator: 'gte', value: '14:00' },
  onSuccess: { type: 'message', message: field },
})

describe('an ending chosen by a time question', () => {
  const timed = {
    fields: [
      { kind: 'table-field', column: 'arrival' },
      { kind: 'standalone', name: 'slot', inputType: 'time' },
      { kind: 'standalone', name: 'note', inputType: 'short-text' },
    ],
    submitTo: { table: 'stays' },
    endings: [ending('arrival'), ending('slot'), ending('note')],
  } as unknown as Form
  const clocks = formTimeQuestions(timed, [
    { name: 'stays', fields: [{ name: 'arrival', type: 'time' }] },
  ])

  test('a table field over a time column compares as a time of day', () => {
    expect(chosenEndingOf(timed, { arrival: '14:30' }, clocks)).toBe(1)
    expect(chosenEndingOf(timed, { arrival: '09:15' }, clocks)).toBeUndefined()
  })

  test('a standalone time question compares as a time of day', () => {
    expect(chosenEndingOf(timed, { slot: '14:00' }, clocks)).toBe(2)
    expect(chosenEndingOf(timed, { slot: '13:59' }, clocks)).toBeUndefined()
  })

  test('a text answer shaped like a time compares as text', () => {
    expect(chosenEndingOf(timed, { note: '14:30' }, clocks)).toBeUndefined()
    const sameText = {
      ...timed,
      endings: [{ ...ending('note'), when: { field: 'note', operator: 'eq', value: '14:30' } }],
    } as unknown as Form
    expect(chosenEndingOf(sameText, { note: '14:30' }, clocks)).toBe(1)
  })
})
