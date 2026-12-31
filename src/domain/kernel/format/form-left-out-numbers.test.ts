/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createFormLeftOutNumbersCounter, formValuesLeaveOutTooMany } from './form-left-out-numbers'

const encoder = new TextEncoder()

const countOf = (...parts: readonly Uint8Array[]): number => {
  const counter = createFormLeftOutNumbersCounter()
  parts.forEach((part) => counter.take(part))
  return counter.leftOut()
}

const sparse = `[${Array.from({ length: 5000 }, () => '{"999":0}').join(',')}]`

describe('the numbers left out by the values of a URL-encoded body', () => {
  test('each name and each value is a text of its own, escapes undone', () => {
    const body = new URLSearchParams({
      _ids: '["1"]',
      _data: '{"notes":"a=b&c+d","9":[{"99":0}]}',
      broken: '{"note":"',
      last: '{"5":0}',
      '{"7":0}': 'x',
    }).toString()
    expect(countOf(encoder.encode(body))).toBe(9 + 99 + 5 + 7)
  })

  test('characters sent bare count as those sent escaped', () => {
    expect(countOf(encoder.encode('_data={"9":0,"note":"a=b"}&x={"5":0}'))).toBe(14)
    expect(countOf(encoder.encode('_data=%7b%229%22%3a0%7d'))).toBe(9)
  })

  test('a percent sign that begins no escape stands for itself', () => {
    expect(countOf(encoder.encode('_data={"a%":"%2","9":0}'))).toBe(9)
    expect(countOf(encoder.encode('_data={"9%zz":0,"%4":1}'))).toBe(0)
  })

  test('every split of a body into two parts gives the same answer', () => {
    const bytes = encoder.encode('a=%7B%229%22%3A0%7D&_data=%7B%22%5Cu0039%22%3A%22%25%2%22%7D&%=1')
    const whole = countOf(bytes)
    expect(whole).toBe(18)
    Array.from({ length: bytes.length + 1 }, (_, at) =>
      expect(countOf(bytes.subarray(0, at), bytes.subarray(at)), `split at ${at}`).toBe(whole)
    )
  })

  test('the reading stops once past the limit', () => {
    const body = encoder.encode(new URLSearchParams({ _data: sparse }).toString())
    expect(createFormLeftOutNumbersCounter().take(body)).toBe(true)
  })
})

describe('the values of a form post already read', () => {
  test('one value, a repeated field and several fields together are held to one bound', () => {
    const half = `[${Array.from({ length: 1250 }, () => '{"999":0}').join(',')}]`
    expect(formValuesLeaveOutTooMany({ tags: sparse })).toBe(true)
    expect(formValuesLeaveOutTooMany({ tags: half })).toBe(false)
    expect(formValuesLeaveOutTooMany({ tags: [half, half] })).toBe(true)
    expect(formValuesLeaveOutTooMany({ tags: half, links: half })).toBe(true)
  })

  test('a file and an ordinary answer are never counted', () => {
    const file = new File([sparse], 'readings.json', { type: 'application/json' })
    expect(formValuesLeaveOutTooMany({ file, notes: '999 bricks', tags: ['a', 'b'] })).toBe(false)
    expect(formValuesLeaveOutTooMany({})).toBe(false)
  })
})
