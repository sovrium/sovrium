/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findTypedAnswerRefusal } from './submit-form-typed-answers'

const restock = [
  { kind: 'standalone', name: 'sku', inputType: 'short-text' },
  { kind: 'standalone', name: 'quantity', inputType: 'number' },
  { kind: 'standalone', name: 'contact', inputType: 'email' },
  { kind: 'standalone', name: 'needed_by', inputType: 'date' },
  { kind: 'table-field', column: 'notes' },
]

describe('findTypedAnswerRefusal', () => {
  test('refuses a number question answered with text, naming it', () => {
    expect(findTypedAnswerRefusal(restock, { sku: 'NB-A5', quantity: 'twelve' })).toEqual({
      name: 'quantity',
      key: 'form.invalidNumberNamed',
    })
  })

  test('accepts a number, written as one or as digits', () => {
    expect(findTypedAnswerRefusal(restock, { quantity: 12 })).toBeUndefined()
    expect(findTypedAnswerRefusal(restock, { quantity: '12.5' })).toBeUndefined()
  })

  test('refuses an email that is none and a date that is no calendar day', () => {
    expect(findTypedAnswerRefusal(restock, { contact: 'camille at example' })?.key).toBe(
      'form.invalidEmailNamed'
    )
    expect(findTypedAnswerRefusal(restock, { needed_by: '2026-02-30' })?.key).toBe(
      'form.invalidDateNamed'
    )
    expect(findTypedAnswerRefusal(restock, { needed_by: '2026-11-17' })).toBeUndefined()
  })

  test('leaves an empty answer, a text question and a table field alone', () => {
    expect(findTypedAnswerRefusal(restock, { quantity: '', sku: 42, notes: 'x' })).toBeUndefined()
  })
})
