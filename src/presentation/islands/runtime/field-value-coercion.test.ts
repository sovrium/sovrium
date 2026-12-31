/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { coerceFieldValue, coerceFieldValues, coercionWordsFrom } from './field-value-coercion'

describe('coerceFieldValue', () => {
  test('a numeric column takes a parseable string as a number', () => {
    expect(coerceFieldValue('12000', 'number', 'Amount')).toEqual({ ok: true, value: 12_000 })
    expect(coerceFieldValue(' 7.5 ', 'decimal', 'Rate')).toEqual({ ok: true, value: 7.5 })
  })

  test('a numeric column refuses prose and names itself', () => {
    expect(coerceFieldValue('Pilot rollout', 'number', 'Amount')).toEqual({
      ok: false,
      reason: 'Amount takes a number',
    })
  })

  test('a numeric column refuses a structure however it is spelled', () => {
    expect(coerceFieldValue(['a'], 'integer', 'Count').ok).toBe(false)
  })

  test('a blank on a numeric column clears it', () => {
    expect(coerceFieldValue('', 'currency', 'Price')).toEqual({ ok: true, value: null })
  })

  test('a boolean column reads the affirmative spellings and refuses the rest', () => {
    expect(coerceFieldValue('yes', 'checkbox', 'Done')).toEqual({ ok: true, value: true })
    expect(coerceFieldValue('0', 'checkbox', 'Done')).toEqual({ ok: true, value: false })
    expect(coerceFieldValue('maybe', 'checkbox', 'Done')).toEqual({
      ok: false,
      reason: 'Done takes yes or no',
    })
  })

  test('a text column renders a typed scalar to text and passes text through', () => {
    expect(coerceFieldValue(12_000, 'single-line-text', 'Stage')).toEqual({
      ok: true,
      value: '12000',
    })
    expect(coerceFieldValue('prospect', 'single-line-text', 'Stage')).toEqual({
      ok: true,
      value: 'prospect',
    })
  })

  test('an unknown type passes text through unchanged', () => {
    expect(coerceFieldValue('x', undefined, 'Any')).toEqual({ ok: true, value: 'x' })
  })
})

describe('coerceFieldValue in the page language', () => {
  test('words a refusal with the words it is handed', () => {
    const words = {
      takesNumber: '{label} attend un nombre',
      takesYesNo: '{label} attend oui ou non',
    }
    expect(coerceFieldValue('Atelier', 'integer', 'Montant', words)).toEqual({
      ok: false,
      reason: 'Montant attend un nombre',
    })
    expect(coerceFieldValue('peut-être', 'checkbox', 'Livré', words)).toEqual({
      ok: false,
      reason: 'Livré attend oui ou non',
    })
  })
})

describe('coercionWordsFrom', () => {
  test('reads the grid keys and keeps English for any key it was not sent', () => {
    expect(coercionWordsFrom({ 'datatable.takesNumber': '{label} attend un nombre' })).toEqual({
      takesNumber: '{label} attend un nombre',
      takesYesNo: '{label} takes yes or no',
    })
    expect(coerceFieldValue('x', 'integer', 'Amount', coercionWordsFrom({}))).toEqual(
      coerceFieldValue('x', 'integer', 'Amount')
    )
  })
})

describe('coerceFieldValues', () => {
  test('splits a map into the accepted half and the named refusals', () => {
    const types = new Map([
      ['amount', 'number'],
      ['stage', 'single-line-text'],
    ])
    const outcome = coerceFieldValues({ amount: 'abc', stage: 'won' }, types, (field) =>
      field === 'amount' ? 'Amount' : field
    )
    expect(outcome.accepted).toEqual({ stage: 'won' })
    expect(outcome.refused).toEqual([{ field: 'amount', reason: 'Amount takes a number' }])
  })
})
