/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createLeftOutNumbersCounter, LEFT_OUT_NUMBERS_LIMIT } from './json-left-out-numbers'
import { createValuesLeftOutCount } from './values-left-out-numbers'

const rows = (count: number): readonly unknown[] =>
  Array.from({ length: count }, () => ({ 999: 0 }))

/** Whether `structure`, counted alone, leaves out more than `limit`. */
const passes = (structure: unknown, limit: number): boolean =>
  createValuesLeftOutCount(limit).takeStructure(structure)

/** Values whose structure and text must count the same. */
const VALUES: readonly (readonly [string, unknown])[] = [
  ['an object of high keys', { 999: 0 }],
  ['a list written as an object', { 0: 'a', 1: 'b', 2: 'c' }],
  ['a gap in the middle', { 0: 'a', 9: 'b' }],
  ['keys that are no plain whole number', { '0999': 1, '-5': 1, '1e2': 1, '': 1, name: 1 }],
  ['a key of a thousand or more', { 1000: 1, 12: 1 }],
  ['objects inside lists and objects', { 5: [{ 7: { 3: 1 } }], name: [[{ 12: 4 }]] }],
  ['a text holding JSON', { note: '{"999":0}' }],
  ['nothing nested', [1, 'a', null, true]],
  ['an empty object', {}],
]

describe('createValuesLeftOutCount', () => {
  test.each([...VALUES])('counts %s alike as a structure and as a text', (_, value) => {
    const counter = createLeftOutNumbersCounter()
    counter.takeText(JSON.stringify(value))
    const leftOut = counter.leftOut()
    expect(passes(value, leftOut)).toBe(false)
    expect(passes(value, leftOut - 1)).toBe(true)
    const text = JSON.stringify(value)
    expect(createValuesLeftOutCount(leftOut).takeText(text)).toBe(false)
    if (leftOut > 0) expect(createValuesLeftOutCount(leftOut - 1).takeText(text)).toBe(true)
  })

  test('adds up every value taken, a text and a structure alike', () => {
    const count = createValuesLeftOutCount(2000)
    expect(count.takeStructure({ 999: 0 })).toBe(false)
    expect(count.takeText('{"999":0}')).toBe(false)
    expect(count.takeStructure({ 2: 0 })).toBe(false)
    expect(count.takeStructure({ 1: 0 })).toBe(true)
    // Past the limit for good.
    expect(count.takeText('no JSON at all')).toBe(true)
  })

  test('holds the shared limit by default', () => {
    const under = Math.floor(LEFT_OUT_NUMBERS_LIMIT / 999)
    expect(createValuesLeftOutCount().takeStructure(rows(under))).toBe(false)
    expect(createValuesLeftOutCount().takeStructure(rows(under + 1))).toBe(true)
    expect(createValuesLeftOutCount().takeText(JSON.stringify(rows(under + 1)))).toBe(true)
  })

  test('ends on an object that holds itself, and on one nested very deep', () => {
    const own: Record<string, unknown> = { 3: 0 }
    own['self'] = own
    expect(passes(own, 3)).toBe(false)
    const deep = Array.from({ length: 200_000 }).reduce<unknown>((inner) => [inner], { 9: 0 })
    expect(passes(deep, 8)).toBe(true)
  })

  test('counts nothing for bytes, a date or a key JSON leaves out', () => {
    expect(passes(new Uint8Array(5000), 0)).toBe(false)
    expect(passes({ at: new Date(0), 999: undefined }, 0)).toBe(false)
  })
})
