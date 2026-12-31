/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { answerAfterTaps, noteTap, type Tap } from './assist-choices'
import { freshRequest } from './assist-session-core'

const tapOf = (id: string, label: string): Tap => ({
  label,
  call: { id, name: 'sovrium_add_entities', arguments: { entities: [{ name: label }] } },
})

describe('answerAfterTaps: the answer to the call the model made', () => {
  test("says the choice and the call made for it, and still reads as the operation's answer", () => {
    const answer = JSON.stringify({ status: 'done', summary: 'Added Customers.' })
    const told = JSON.parse(answerAfterTaps([tapOf('c1', 'Customers')], 'c1', answer)) as Record<
      string,
      unknown
    >
    expect(told).toMatchObject({ status: 'done', summary: 'Added Customers.' })
    expect(told['chosen']).toContain('The person chose "Customers"')
    expect(told['chosen']).toContain('sovrium_add_entities')
  })

  test('goes before an answer in plain words', () => {
    const told = answerAfterTaps([tapOf('c1', 'Customers')], 'c1', 'Not done: out of reach.')
    expect(told).toContain('The person chose "Customers"')
    expect(told).toEndWith('Not done: out of reach.')
  })

  test('another call of the model is answered as it is', () => {
    expect(answerAfterTaps([tapOf('c1', 'Customers')], 'c2', 'Fine.')).toBe('Fine.')
    expect(answerAfterTaps([], 'c1', 'Fine.')).toBe('Fine.')
  })
})

describe('noteTap', () => {
  test('keeps the taps that answer one call of the model, and starts again at the next', () => {
    const state = freshRequest('turn-1', 'Show me my customers')
    noteTap(state, tapOf('c1', 'Customers'))
    noteTap(state, tapOf('c1', 'Companies'))
    expect(state.taps.map((tap) => tap.label)).toEqual(['Customers', 'Companies'])
    noteTap(state, tapOf('c2', 'Orders'))
    expect(state.taps.map((tap) => tap.label)).toEqual(['Orders'])
  })
})
