/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaresEngineDate,
  isEngineDateField,
  isMisdeclaredEngineDate,
  ownsItsColumn,
  withoutEngineDateValues,
} from './engine-date-name-service'

describe('isMisdeclaredEngineDate', () => {
  test('a field named after an engine date with another type is misdeclared', () => {
    expect(isMisdeclaredEngineDate({ name: 'updated_at', type: 'datetime' })).toBe(true)
    expect(isMisdeclaredEngineDate({ name: 'created_at', type: 'date' })).toBe(true)
    expect(isMisdeclaredEngineDate({ name: 'deleted_at', type: 'updated-at' })).toBe(true)
  })

  test('the engine type under its own name, or another name, is not', () => {
    expect(isMisdeclaredEngineDate({ name: 'updated_at', type: 'updated-at' })).toBe(false)
    expect(isMisdeclaredEngineDate({ name: 'updated_on', type: 'datetime' })).toBe(false)
  })
})

describe('declaresEngineDate', () => {
  test('reads only a field of the engine type as declaring the column', () => {
    expect(declaresEngineDate([{ name: 'created_at', type: 'created-at' }], 'created_at')).toBe(
      true
    )
    expect(declaresEngineDate([{ name: 'created_at', type: 'date' }], 'created_at')).toBe(false)
    expect(declaresEngineDate([], 'created_at')).toBe(false)
  })
})

describe('ownsItsColumn', () => {
  test('every field but a misdeclared engine date builds its own column', () => {
    expect(ownsItsColumn({ name: 'label', type: 'single-line-text' })).toBe(true)
    expect(ownsItsColumn({ name: 'updated_at', type: 'updated-at' })).toBe(true)
    expect(ownsItsColumn({ name: 'updated_at', type: 'datetime' })).toBe(false)
  })
})

describe('withoutEngineDateValues', () => {
  const tables = [
    {
      name: 'costs',
      fields: [
        { name: 'label', type: 'single-line-text' },
        { name: 'created_at', type: 'datetime' },
        { name: 'updated_at', type: 'updated-at' },
      ],
    },
  ]

  test('drops the value sent for a field named after an engine date under another type', () => {
    const sent = { label: 'Courier fee', created_at: '2020-01-01T00:00:00.000Z' }
    expect(withoutEngineDateValues(tables, 'costs', sent)).toEqual({ label: 'Courier fee' })
  })

  test('drops a field of an engine-date type too, whatever its name', () => {
    const typed = [{ name: 'costs', fields: [{ name: 'archived_on', type: 'deleted-at' }] }]
    const sent = { label: 'Courier fee', archived_on: '2020-01-01T00:00:00.000Z' }
    expect(withoutEngineDateValues(typed, 'costs', sent)).toEqual({ label: 'Courier fee' })
    expect(isEngineDateField({ name: 'archived_on', type: 'deleted-at' })).toBe(true)
    expect(isEngineDateField({ name: 'starts_at', type: 'datetime' })).toBe(false)
  })

  test('leaves values naming no engine date, an undeclared name and any other table as sent', () => {
    const sent = { label: 'Courier fee' }
    expect(withoutEngineDateValues(tables, 'costs', sent)).toBe(sent)
    expect(withoutEngineDateValues(tables, 'invoices', { created_at: 'x' })).toEqual({
      created_at: 'x',
    })
    expect(withoutEngineDateValues(undefined, 'costs', sent)).toBe(sent)
  })
})
