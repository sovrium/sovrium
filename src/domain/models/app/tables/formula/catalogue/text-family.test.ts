/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { num, txt } from './formula-value'
import { TEXT_FAMILY } from './text-family'

describe('the text family answers its golden cases', () => {
  for (const entry of TEXT_FAMILY) {
    test(entry.name, () => {
      for (const each of entry.golden) {
        expect(entry.implement(each.args), JSON.stringify(each.args)).toEqual(each.expected)
      }
    })
  }
})

const entry = (name: string) => TEXT_FAMILY.find((each) => each.name === name)!

describe('a text function charges what it produces before building it', () => {
  test('REPT asks for the steps of its whole result first, and builds nothing when refused', () => {
    const asked: number[] = []
    const refusing = { take: (steps: number) => (asked.push(steps), false) }
    const result = entry('REPT').implement([txt('ab'), num(16_384)], refusing)
    expect(asked).toEqual([1024])
    expect(result.kind).toBe('error')
  })

  test('PADSTART, CONCAT and SUBSTITUTE ask before they build', () => {
    const asked: number[] = []
    const recording = { take: (steps: number) => (asked.push(steps), true) }
    expect(entry('PADSTART').implement([txt('7'), num(64), txt('0')], recording)).toEqual(
      txt(`${'0'.repeat(63)}7`)
    )
    expect(entry('CONCAT').implement([txt('a'.repeat(40)), txt('b')], recording)).toEqual(
      txt(`${'a'.repeat(40)}b`)
    )
    expect(entry('SUBSTITUTE').implement([txt('a-b'), txt('-'), txt('+')], recording)).toEqual(
      txt('a+b')
    )
    expect(asked).toEqual([2, 2, 1])
  })
})
