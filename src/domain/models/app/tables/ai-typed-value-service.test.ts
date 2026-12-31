/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isAcceptedProposal, isTypedAiValue, storedFormOf } from './ai-typed-value-service'

describe('isTypedAiValue', () => {
  test('any explicit value is typed on a create', () => {
    expect(isTypedAiValue({ op: 'insert', kind: 'ai-summary', incoming: 'Kept.' })).toBe(true)
    expect(isTypedAiValue({ op: 'insert', kind: 'ai-summary', incoming: '' })).toBe(false)
  })

  test('the stored value sent back unchanged is not typed on an update', () => {
    expect(
      isTypedAiValue({ op: 'update', kind: 'ai-summary', incoming: 'Same.', stored: 'Same.' })
    ).toBe(false)
  })

  test('a value that differs from the stored one is typed on an update', () => {
    expect(
      isTypedAiValue({ op: 'update', kind: 'ai-summary', incoming: 'Mine.', stored: 'Draft.' })
    ).toBe(true)
    expect(isTypedAiValue({ op: 'update', kind: 'ai-summary', incoming: 'Mine.' })).toBe(true)
  })

  test('a JSON kind compares the stored text and key order as one value', () => {
    expect(
      isTypedAiValue({
        op: 'update',
        kind: 'ai-extract',
        incoming: { city: 'Brest', port: 'Nord' },
        stored: '{"port":"Nord","city":"Brest"}',
      })
    ).toBe(false)
    expect(
      isTypedAiValue({ op: 'update', kind: 'ai-tag', incoming: ['a', 'b'], stored: ['a', 'c'] })
    ).toBe(true)
  })

  test('an empty value is never typed', () => {
    expect(isTypedAiValue({ op: 'update', kind: 'ai-tag', incoming: [], stored: ['a'] })).toBe(
      false
    )
    expect(isTypedAiValue({ op: 'update', kind: 'ai-summary', incoming: null })).toBe(false)
  })
})

describe('isAcceptedProposal', () => {
  test('writing the proposal back accepts it, another text does not', () => {
    const proposal = 'The quay reopens Monday.'
    expect(isAcceptedProposal({ kind: 'ai-summary', incoming: proposal, proposal })).toBe(true)
    expect(isAcceptedProposal({ kind: 'ai-summary', incoming: 'Mine.', proposal })).toBe(false)
  })

  test('an empty write accepts nothing', () => {
    expect(isAcceptedProposal({ kind: 'ai-summary', incoming: '', proposal: '' })).toBe(false)
    expect(isAcceptedProposal({ kind: 'ai-summary', incoming: null, proposal: 'x' })).toBe(false)
  })

  test('a JSON kind accepts its proposal in any key order', () => {
    const proposal = storedFormOf('ai-extract', { b: 2, a: 1 })
    expect(isAcceptedProposal({ kind: 'ai-extract', incoming: { a: 1, b: 2 }, proposal })).toBe(
      true
    )
    expect(isAcceptedProposal({ kind: 'ai-extract', incoming: { a: 2 }, proposal })).toBe(false)
  })
})

/** A JSON list of objects, each leaving out 999 whole numbers: over the bound from 2,100 of them. */
const sparse = (count: number, gap = ''): string =>
  `[${Array(count).fill(`{"999":${gap}0}`).join(',')}]`

describe('a JSON text past the bound a write is held to', () => {
  test('stays the text it is, where one within it is read as its value', () => {
    expect(storedFormOf('ai-extract', sparse(2, ' '))).toBe(storedFormOf('ai-extract', sparse(2)))
    expect(storedFormOf('ai-extract', sparse(2200, ' '))).not.toBe(
      storedFormOf('ai-extract', sparse(2200))
    )
  })
})
