/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decideSelect, isSelectType } from './select-field-service'

const choicesOf = (choices: readonly unknown[], values: readonly string[] = []) => ({
  tool: 'airtable' as const,
  options: { choices },
  values,
})

const SELECT = { outcome: 'mapped', sovrium: 'single-select' } as const

describe('isSelectType', () => {
  test('names the three option-list types', () => {
    expect(
      ['single-select', 'multi-select', 'status'].every((type) => isSelectType(type as never))
    ).toBe(true)
    expect(isSelectType('single-line-text')).toBe(false)
  })
})

describe('decideSelect', () => {
  test('a select with clean choices is mapped as it is', () => {
    expect(decideSelect(SELECT, choicesOf([{ name: 'Open' }, { name: 'Done' }]))).toEqual({
      type: 'single-select',
      settings: { options: ['Open', 'Done'] },
      outcome: 'mapped',
      seeded: true,
    })
  })

  test('a dropped choice degrades the field and says why', () => {
    const decision = decideSelect(SELECT, choicesOf([{ name: 'Open' }, { name: '' }]))
    expect(decision).toMatchObject({ type: 'single-select', outcome: 'degraded' })
    expect(decision.reason).toContain('no name')
  })

  test('a select with no choice and no value becomes a text field', () => {
    expect(decideSelect(SELECT, choicesOf([], ['']))).toMatchObject({
      type: 'single-line-text',
      settings: {},
      outcome: 'degraded',
    })
  })

  test('a select with no declared choice keeps the values its records hold', () => {
    expect(decideSelect(SELECT, choicesOf([], ['Open']))).toMatchObject({
      type: 'single-select',
      settings: { options: ['Open'] },
    })
  })

  test("keeps a lossy row's own reason beside its notes", () => {
    const lossy = { outcome: 'degraded', sovrium: 'status', reason: 'Groups are dropped.' } as const
    expect(decideSelect(lossy, choicesOf([{ name: 'A' }, { name: 'A' }])).reason).toMatch(
      /^Groups are dropped\. The choice "A"/
    )
  })
})
