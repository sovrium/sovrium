/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldSettingsOf, selectOptionNotes } from './field-settings-service'

describe('fieldSettingsOf', () => {
  test('lists declared choices with their colour, then undeclared values', () => {
    const settings = fieldSettingsOf('single-select', {
      tool: 'airtable',
      options: {
        choices: [
          { name: 'Todo', color: 'redLight2' },
          { name: 'Done', color: 'notAColour' },
        ],
      },
      values: ['Done', 'Blocked', undefined],
    })
    expect(settings).toEqual({
      options: [{ value: 'Todo', color: '#FFDCE5' }, 'Done', 'Blocked'],
    })
  })

  test("reads Notion's options for a select and a status", () => {
    const options = {
      options: [
        { name: 'Done', color: 'green' },
        { name: 'Todo', color: 'nope' },
      ],
    }
    expect(
      fieldSettingsOf('status', { tool: 'notion', options, values: ['Done', 'Later'] })
    ).toEqual({
      options: [{ value: 'Done', color: '#DBEDDB' }, 'Todo', 'Later'],
    })
  })

  test('reads currency code and precision, rating scale and duration format', () => {
    const input = { tool: 'airtable' as const, values: [] }
    expect(
      fieldSettingsOf('currency', { ...input, options: { symbol: '€', precision: 2 } })
    ).toEqual({ currency: 'EUR', precision: 2 })
    expect(fieldSettingsOf('rating', { ...input, options: { max: 5 } })).toEqual({ max: 5 })
    expect(fieldSettingsOf('rating', { ...input, options: { max: 50 } })).toEqual({})
    expect(fieldSettingsOf('duration', { ...input, options: { durationFormat: 'h:mm' } })).toEqual({
      displayFormat: 'h:mm',
    })
    expect(
      fieldSettingsOf('duration', { ...input, options: { durationFormat: 'h:mm:ss.SS' } })
    ).toEqual({})
  })

  test('lets a user field hold several people only when a record does', () => {
    const one = { kind: 'user' as const, email: 'a@example.com' }
    expect(fieldSettingsOf('user', { tool: 'airtable', options: {}, values: [one] })).toEqual({})
    expect(
      fieldSettingsOf('user', { tool: 'airtable', options: {}, values: [[one, one]] })
    ).toEqual({ allowMultiple: true })
  })
})

const input = (choices: readonly unknown[], values: readonly string[] = []) => ({
  tool: 'airtable' as const,
  options: { choices },
  values,
})

describe('select choices a Sovrium option cannot hold', () => {
  test('an unnamed choice is dropped, and a record holding it adds no option', () => {
    const choices = [
      { id: 'a', name: 'Open' },
      { id: 'b', name: '' },
    ]
    expect(fieldSettingsOf('single-select', input(choices, ['', 'Open']))).toEqual({
      options: ['Open'],
    })
    expect(selectOptionNotes(input(choices))).toEqual([
      'A choice has no name, so it was dropped; the records that held it are left empty.',
    ])
  })

  test('a repeated name is kept once, in its first place', () => {
    const choices = [
      { id: 'a', name: 'One' },
      { id: 'b', name: 'Two' },
      { id: 'c', name: 'One' },
    ]
    expect(fieldSettingsOf('multi-select', input(choices))).toEqual({ options: ['One', 'Two'] })
    expect(selectOptionNotes(input(choices))).toEqual([
      'The choice "One" is declared more than once; it is kept once, and every record keeps it.',
    ])
  })

  test('names that differ only by case are two options', () => {
    const choices = [
      { id: 'a', name: 'One' },
      { id: 'b', name: 'one' },
    ]
    expect(fieldSettingsOf('status', input(choices))).toEqual({ options: ['One', 'one'] })
    expect(selectOptionNotes(input(choices))).toEqual([])
  })

  test("reads Baserow's select options by their value", () => {
    const settings = fieldSettingsOf('single-select', {
      tool: 'baserow',
      options: {
        select_options: [
          { id: 1, value: 'Retail', color: 'blue' },
          { id: 2, value: '' },
        ],
      },
      values: [],
    })
    expect(settings).toEqual({ options: ['Retail'] })
  })

  test('no choice gives no option', () => {
    expect(fieldSettingsOf('single-select', input([]))).toEqual({ options: [] })
  })
})
