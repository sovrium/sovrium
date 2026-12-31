/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type FieldPart } from './edit-operation-app-parts-service'
import {
  detailWords,
  exampleHeld,
  filledWithoutAnyone,
  heldValue,
  mayStartWithValue,
  startingValue,
} from './edit-operation-held-value-service'
import { KNOWN_FIELD_TYPES } from './tables/fields/field-types/advanced/unknown-field'

const detail = (type: string, more: object = {}): FieldPart => {
  const raw = { id: 1, name: 'thing', label: 'Thing', type, ...more }
  const field = readAppParts({ tables: [{ id: 1, name: 'steps', fields: [raw] }] }).entities[0]
    ?.fields[0]
  if (field === undefined) throw new Error('no detail')
  return field
}

const STAGES = { options: ['New', 'Won'] }

describe('startingValue', () => {
  test('takes a day as the engine reads it, and no other words', () => {
    const day = detail('date')
    expect(
      ['Today', 'NOW', '$today', "aujourd'hui", '2026-01-31'].map((said) =>
        startingValue(day, said)
      )
    ).toEqual(['today', 'now', 'today', 'today', '2026-01-31'])
    for (const said of ['the day after the fair', '2026-02-30', 'in 2 days', 'last 7 days', 5])
      expect(startingValue(day, said)).toBeUndefined()
  })

  test('takes a day written the way the detail writes one', () => {
    expect(startingValue(detail('date', { dateFormat: 'European' }), '31/01/2026')).toBe(
      '31/01/2026'
    )
    expect(startingValue(detail('date'), '31/01/2026')).toBeUndefined()
  })

  test('takes a moment with or without its hour', () => {
    const moment = detail('datetime')
    expect(startingValue(moment, 'now()')).toBe('now')
    expect(startingValue(moment, '2026-01-31T14:30')).toBe('2026-01-31T14:30')
    expect(startingValue(moment, '2026-01-31')).toBe('2026-01-31')
    expect(startingValue(moment, 'soon')).toBeUndefined()
  })

  test('writes a choice in the spelling of the app, in a list where several are taken', () => {
    expect(startingValue(detail('single-select', STAGES), 'wòn')).toBe('Won')
    expect(startingValue(detail('multi-select', STAGES), 'won')).toEqual(['Won'])
    expect(startingValue(detail('status', STAGES), 'Sold')).toBeUndefined()
  })

  test('is the person who adds the record, and nobody by name', () => {
    expect(startingValue(detail('user'), 'me')).toBe('$currentUser')
    expect(startingValue(detail('user'), 'Marie')).toBeUndefined()
  })

  test('keeps any text a text holds, the digits of a number too', () => {
    expect(startingValue(detail('single-line-text'), 'soon')).toBe('soon')
    expect(startingValue(detail('long-text'), 5)).toBe('5')
    expect(startingValue(detail('single-line-text'), true)).toBeUndefined()
  })
})

describe('heldValue', () => {
  test('reads a number, a yes or no and an hour as they are said', () => {
    expect(heldValue(detail('currency'), '1 200 €')).toBe(1200)
    expect(heldValue(detail('checkbox'), 'Oui')).toBe(true)
    expect(heldValue(detail('time'), '8:05')).toBe('08:05:00')
    expect(heldValue(detail('duration'), '90')).toBe(90)
  })

  test('keeps a whole number whole, and a number within its bounds', () => {
    expect(heldValue(detail('integer'), '2.5')).toBeUndefined()
    expect(heldValue(detail('rating', { max: 5 }), 9)).toBeUndefined()
    expect(heldValue(detail('rating', { max: 5 }), 0)).toBeUndefined()
    expect(heldValue(detail('progress'), 200)).toBeUndefined()
    expect(heldValue(detail('decimal', { min: 1 }), 0)).toBeUndefined()
  })

  test('refuses an address, a phone, a link and a colour of another form', () => {
    for (const type of ['email', 'phone-number', 'url', 'color', 'time', 'checkbox', 'number'])
      expect(heldValue(detail(type), 'the day after the fair')).toBeUndefined()
  })
})

describe('what a refusal says', () => {
  test('shows a value the detail holds, within its bounds', () => {
    for (const type of KNOWN_FIELD_TYPES) {
      const shown = exampleHeld(detail(type, STAGES))
      if (shown !== undefined && 'value' in shown)
        expect(startingValue(detail(type, STAGES), shown.value)).toBeDefined()
    }
    expect(exampleHeld(detail('rating', { max: 2 }))).toEqual({ value: 2 })
    expect(exampleHeld(detail('date'))).toEqual({ days: '"today" or a date as 2026-01-31' })
  })

  test('names the detail, with its unit', () => {
    expect(detailWords(detail('email'))).toBe('an email detail')
    expect(detailWords(detail('duration'))).toBe('a duration detail, in seconds')
    expect(detailWords(detail('barcode'))).toBeUndefined()
  })
})

describe('who may write a detail', () => {
  test('nobody writes what the app fills in or works out', () => {
    expect(filledWithoutAnyone(detail('autonumber'))).toBe('filled in by the app itself')
    expect(filledWithoutAnyone(detail('formula'))).toBe('worked out from other details')
    expect(filledWithoutAnyone(detail('email'))).toBeUndefined()
  })

  test('a link, a file and a place start with nothing', () => {
    expect(
      ['relationship', 'single-attachment', 'geolocation', 'date'].map((type) =>
        mayStartWithValue(detail(type))
      )
    ).toEqual([false, false, false, true])
  })
})
