/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { digestChanges, fillsPlaceholders } from './digest-service'

const board = (children: readonly unknown[]): string =>
  JSON.stringify({ additive: true, attributes: { class: 'card' }, children })

describe('fillsPlaceholders', () => {
  test('a sample in a placeholder keeps every other character', () => {
    expect(fillsPlaceholders('Welcome back, [name]', 'Welcome back, Ada')).toBe(true)
    expect(fillsPlaceholders('Welcome back, [name]', 'Good morning, team')).toBe(false)
    expect(fillsPlaceholders('1', 'Keep the read model')).toBe(true)
    expect(fillsPlaceholders('Open tickets', 'Open requests')).toBe(false)
  })
})

describe('digestChanges', () => {
  test('two equal digests differ by nothing', () => {
    expect(digestChanges({ baseline: board(['A']), drawn: board(['A']) })).toEqual([])
  })

  test('reads the strings a drawing changed', () => {
    expect(
      digestChanges({ baseline: board(['Open', '42']), drawn: board(['Open', '43']) })
    ).toEqual([{ before: '42', after: '43' }])
  })

  test('sets aside what an additive drawing adds, and a sample in a placeholder', () => {
    const before = board([{ tag: 'p', attributes: {}, children: ['Hi [name]'] }])
    const after = board([
      { tag: 'div', attributes: { class: 'note' }, children: ['added'] },
      { tag: 'p', attributes: {}, children: ['Hi Ada'] },
    ])
    expect(digestChanges({ baseline: before, drawn: after })).toEqual([])
  })

  test('a lost element is a change of structure', () => {
    expect(
      digestChanges({
        baseline: board([{ tag: 'p', attributes: {}, children: [] }]),
        drawn: board([]),
      })
    ).toBeUndefined()
  })

  test('a digest that is not additive is compared strictly', () => {
    expect(
      digestChanges({ baseline: JSON.stringify(['Hi [name]']), drawn: JSON.stringify(['Hi Ada']) })
    ).toEqual([{ before: 'Hi [name]', after: 'Hi Ada' }])
    expect(
      digestChanges({ baseline: JSON.stringify(['A']), drawn: JSON.stringify(['A', 'B']) })
    ).toBeUndefined()
  })
})
