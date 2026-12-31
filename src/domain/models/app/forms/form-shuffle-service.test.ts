/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shuffled, shuffleWithinSections, type RandomUnit } from './form-shuffle-service'

/** A random source replaying the given draws, then zeros. */
const replay = (draws: ReadonlyArray<number>): RandomUnit => {
  const queue = [...draws]
  return () => queue.shift() ?? 0
}

/** The step an item of the grouped example belongs to. */
const stepOf = (item: string) => (item.startsWith('one') ? 'one' : 'two')

describe('shuffled', () => {
  test('keeps every item once, in the order of the draws', () => {
    expect(shuffled(['a', 'b', 'c'], replay([0.9, 0.1, 0.5]))).toEqual(['b', 'c', 'a'])
  })

  test('leaves the input untouched', () => {
    const items = ['a', 'b']
    shuffled(items, replay([0.9, 0.1]))
    expect(items).toEqual(['a', 'b'])
  })
})

describe('shuffleWithinSections', () => {
  const rules = {
    isSection: (item: string) => item.startsWith('#'),
    keepsPlace: (item: string) => item === 'email' || item === 'consent',
  }

  test('keeps sections and fixed items in place, and moves items only inside their section', () => {
    const items = ['email', '#meal', 'starter', 'main', '#visit', 'service', 'noise', 'consent']
    const out = shuffleWithinSections(items, rules, replay([0.9, 0.1, 0.8, 0.2]))
    expect(out).toEqual([
      'email',
      '#meal',
      'main',
      'starter',
      '#visit',
      'noise',
      'service',
      'consent',
    ])
  })

  test('a list without sections shuffles as one', () => {
    expect(shuffleWithinSections(['a', 'b', 'c'], rules, replay([0.5, 0.9, 0.1]))).toEqual([
      'c',
      'a',
      'b',
    ])
  })

  test('an item moves only among the places of its own group, such as its step', () => {
    const out = shuffleWithinSections(
      ['one-a', 'two-a', 'one-b', 'two-b'],
      { ...rules, groupOf: stepOf },
      replay([0.9, 0.1, 0.9, 0.1])
    )
    expect(out.filter((item) => stepOf(item) === 'one')).toHaveLength(2)
    expect(out.map(stepOf)).toEqual(['one', 'two', 'one', 'two'])
    expect(out).toEqual(['one-b', 'two-b', 'one-a', 'two-a'])
  })
})
