/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormOptionLimits } from './form-option-limit-validation'

const withField = (field: object) => ({ forms: [{ name: 'booking', fields: [field] }] })

/** A booking filed into a table whose session column is write-only or not. */
const bookingInto = (writeOnly: boolean) => ({
  tables: [
    { name: 'bookings', fields: [{ name: 'session', type: 'single-line-text', writeOnly }] },
  ],
  forms: [
    {
      name: 'booking',
      submitTo: { table: 'bookings', mapping: { session: 'session' } },
      fields: [
        {
          kind: 'standalone',
          name: 'session',
          inputType: 'radio',
          options: [{ value: 'a', limit: 2 }],
        },
      ],
    },
  ],
})

describe('validateFormOptionLimits', () => {
  test('accepts a limit on a radio and a table field', () => {
    expect(
      validateFormOptionLimits(
        withField({
          kind: 'standalone',
          name: 'slot',
          inputType: 'radio',
          options: [{ value: 'a', limit: 2, showRemaining: true }],
        })
      )
    ).toEqual([])
    expect(
      validateFormOptionLimits(
        withField({ kind: 'table-field', column: 'slot', options: [{ value: 'a', limit: 2 }] })
      )
    ).toEqual([])
  })

  test('refuses showRemaining without a limit, naming the form and the option', () => {
    const [refusal] = validateFormOptionLimits(
      withField({
        kind: 'standalone',
        name: 'slot',
        inputType: 'radio',
        options: [{ value: 'a', showRemaining: true }],
      })
    )
    expect(refusal).toContain('"booking"')
    expect(refusal).toContain('"a"')
    expect(refusal).toContain('showRemaining')
  })

  test('refuses a limit on a ranking, a matrix and a question whose choices come from a table', () => {
    const cases = [
      { kind: 'standalone', name: 'r', inputType: 'ranking', options: [{ value: 'a', limit: 1 }] },
      { kind: 'table-field', column: 'r', ranking: true, options: [{ value: 'a', limit: 1 }] },
      { kind: 'table-field', column: 'm', matrix: {}, options: [{ value: 'a', limit: 1 }] },
      {
        kind: 'standalone',
        name: 's',
        inputType: 'select',
        optionsSource: { table: 't' },
        options: [{ value: 'a', limit: 1 }],
      },
    ]
    expect(cases.map((field) => validateFormOptionLimits(withField(field)).length)).toEqual([
      1, 1, 1, 1,
    ])
  })

  test('refuses a limit on a question written to a write-only column, and keeps it elsewhere', () => {
    expect(validateFormOptionLimits(bookingInto(true))[0]).toMatch(
      /Form "booking": option "a" of field "session"[\s\S]*write-only column "session"/
    )
    expect(validateFormOptionLimits(bookingInto(false))).toEqual([])
  })
})
