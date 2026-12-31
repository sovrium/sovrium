/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { appTablesOf } from './match-app-service'
import { fitValue, writtenText } from './match-values-service'
import type { CanonicalValue } from './canonical-base'

const field = (type: string, extra: Readonly<Record<string, unknown>> = {}) =>
  appTablesOf({ tables: [{ name: 't', fields: [{ name: 'f', type, ...extra }] }] }, undefined)[0]!
    .fields[0]!

const fit = (type: string, value: CanonicalValue | undefined, extra = {}, more = {}) =>
  fitValue(field(type, extra), value, { zone: 'UTC', ...more })

const fits = (value: unknown) => ({ kind: 'fits', value }) as never
const unfit = { kind: 'unfit' } as const

describe('fitValue', () => {
  test('gives nothing for an empty cell', () => {
    expect([undefined, null, '  ', []].map((one) => fit('currency', one).kind)).toEqual([
      'empty',
      'empty',
      'empty',
      'empty',
    ])
  })

  test('reads an amount as it is written, and never bends a sentence into one', () => {
    expect(fit('currency', '1250.50')).toEqual(fits(1250.5))
    expect(fit('currency', 'around 300')).toEqual(unfit)
    expect(fit('rating', 9, { max: 5 })).toEqual(unfit)
  })

  test('reads a box in English and in French', () => {
    expect(fit('checkbox', 'Oui')).toEqual(fits(true))
    expect(fit('checkbox', 'no')).toEqual(fits(false))
    expect(fit('checkbox', 'maybe')).toEqual(unfit)
  })

  test('keeps the day of a moment, and reads a day only when it says which part is the month', () => {
    expect(fit('date', '2026-03-14T09:00:00.000Z')).toEqual(fits('2026-03-14'))
    expect(fit('date', '25/12/2026')).toEqual(fits('2026-12-25'))
    expect(fit('date', '03/04/2026')).toEqual(unfit)
    expect(fit('date', '2026-02-30')).toEqual(unfit)
  })

  test('refuses a line longer than the database stores, never a long text', () => {
    const text = 'a'.repeat(300)
    expect(fit('single-line-text', text, {}, { maxLineLength: 255 })).toEqual(unfit)
    expect(fit('single-line-text', text)).toEqual(fits(text))
    expect(fit('long-text', text, {}, { maxLineLength: 255 })).toEqual(fits(text))
  })

  test('puts each choice where it was placed, and one only in a field of one', () => {
    const choices = { placed: new Map([['Signed', 'Won']]), added: [] }
    expect(fit('single-select', 'Signed', {}, { choices })).toEqual(fits('Won'))
    expect(fit('single-select', ['Signed', 'Lost'], {}, { choices })).toEqual(unfit)
    expect(fit('multi-select', ['Signed', 'Lost'], {}, { choices })).toEqual(fits(['Won', 'Lost']))
  })

  test('takes several people or files only where the field does', () => {
    const user = { kind: 'user', email: 'a@x.example' } as const
    expect(fit('user', [user, user])).toEqual(unfit)
    expect(fit('user', [user, user], { allowMultiple: true })).toEqual(fits([user, user]))
    expect(fit('user', 'someone')).toEqual(unfit)
  })
})

describe('writtenText', () => {
  test('writes a list as its items', () => {
    expect(writtenText(['a', 'b'])).toBe('a, b')
  })
})
