/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormDateRanges } from './form-date-range-validation'

const tables = [
  {
    name: 'stays',
    fields: [
      { name: 'check_in', type: 'date' },
      { name: 'check_out', type: 'date' },
      { name: 'arrival_time', type: 'time' },
      { name: 'room', type: 'single-line-text' },
    ],
  },
]

type FormShape = Parameters<typeof validateFormDateRanges>[0][number]

const formWith = (
  fields: NonNullable<FormShape['fields']>,
  extra: Partial<FormShape> = {}
): ReadonlyArray<FormShape> => [
  { name: 'stay-request', submitTo: { table: 'stays' }, fields, ...extra },
]

/** The refusal of a range read by `who`. */
const readRefusal = (who: string) =>
  `Form 'stay-request': ${who} reads 'holiday', a date range, which a condition, a calculation or a recall cannot read`

describe('validateFormDateRanges', () => {
  test('accepts a range over two date columns', () => {
    expect(
      validateFormDateRanges(
        formWith([{ kind: 'table-field', column: 'check_in', rangeEnd: 'check_out' }]),
        tables
      )
    ).toBeUndefined()
  })

  test('refuses a range started on a column that is not a date', () => {
    expect(
      validateFormDateRanges(
        formWith([{ kind: 'table-field', column: 'room', rangeEnd: 'check_out' }]),
        tables
      )
    ).toBe(
      "Form 'stay-request': field 'room' sets rangeEnd, but 'room' is not a date column of table 'stays'"
    )
  })

  test('refuses an end on a column that is not a date, or on its own column', () => {
    expect(
      validateFormDateRanges(
        formWith([{ kind: 'table-field', column: 'check_in', rangeEnd: 'arrival_time' }]),
        tables
      )
    ).toBe(
      "Form 'stay-request': field 'check_in' sets rangeEnd 'arrival_time', which is not a date column of table 'stays'"
    )
    expect(
      validateFormDateRanges(
        formWith([{ kind: 'table-field', column: 'check_in', rangeEnd: 'check_in' }]),
        tables
      )
    ).toBe("Form 'stay-request': field 'check_in' sets rangeEnd to its own column")
  })

  test('refuses a standalone range mapped into one column', () => {
    const holiday = { kind: 'standalone', name: 'holiday', inputType: 'date-range' }
    expect(
      validateFormDateRanges(
        formWith([holiday], {
          submitTo: { table: 'stays', mapping: { holiday: 'check_in' } },
        }),
        tables
      )
    ).toBe(
      "Form 'stay-request': question 'holiday' is a date range, which submitTo.mapping cannot write into the one column 'check_in'; ask it as a table field with rangeEnd"
    )
    expect(validateFormDateRanges(formWith([holiday]), tables)).toBeUndefined()
  })

  test('refuses an end another field asks', () => {
    expect(
      validateFormDateRanges(
        formWith([
          { kind: 'table-field', column: 'check_in', rangeEnd: 'check_out' },
          { kind: 'table-field', column: 'check_out' },
        ]),
        tables
      )
    ).toBe(
      "Form 'stay-request': field 'check_in' sets rangeEnd 'check_out', which another field of the form also asks"
    )
  })

  test('refuses a condition, a calculation, a recall or a step reading a range', () => {
    const range = { kind: 'standalone', name: 'holiday', inputType: 'date-range' }
    expect(
      validateFormDateRanges(
        formWith([
          range,
          {
            kind: 'standalone',
            name: 'pet',
            inputType: 'short-text',
            visibleWhen: { field: 'holiday', operator: 'eq', value: 'x' },
          },
        ]),
        tables
      )
    ).toBe(readRefusal("field 'pet'"))
    expect(
      validateFormDateRanges(
        formWith([range, { kind: 'calculation', name: 'days', formula: '{{holiday}}' }]),
        tables
      )
    ).toBe(readRefusal("field 'days'"))
    expect(
      validateFormDateRanges(
        formWith([range, { kind: 'section', label: 'About {{holiday}}' }]),
        tables
      )
    ).toBe(readRefusal("field 'section'"))
    expect(
      validateFormDateRanges(
        formWith([range], {
          steps: [{ id: 'one', visibleWhen: { field: 'holiday', operator: 'notEmpty' } }],
        }),
        tables
      )
    ).toBe(readRefusal("step 'one'"))
  })
})
