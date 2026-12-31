/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  DimensionValueSchema,
  DurationValueSchema,
  EasingValueSchema,
  ladderRecord,
} from './token-value-schemas'

const ladder = ladderRecord(DimensionValueSchema, 'design.spacing', 'Spacing Step', {
  keyExamples: ['4'],
})
const decodeLadder = (input: unknown): unknown =>
  Schema.decodeUnknownSync(ladder)(input, { onExcessProperty: 'error' })

describe('ladderRecord', () => {
  test('keeps EVERY declared step — the whole point of a record-level key check', () => {
    // Effect v4's `Schema.Record` silently DROPS an entry whose KEY fails a key
    // schema. So the assertion that matters is not "it decoded" but "nothing
    // was lost": a decode that succeeds while emptying the block is the exact
    // defect this helper is arranged to make impossible.
    const steps = { '0': '0px', px: '1px', '0-5': '0.125rem', '4': '1rem', '2xs': '0.5rem' }

    expect(decodeLadder(steps)).toEqual(steps)
  })

  test('REFUSES a malformed key by name instead of dropping it', () => {
    // The key survives to be named in the message. That is the difference
    // between this arrangement and a key schema.
    expect(() => decodeLadder({ containerSmall: '1rem' })).toThrow(/containerSmall/)
  })

  test('quotes the CONFIG PATH it was built for, so two ladders give different advice', () => {
    const motion = ladderRecord(DurationValueSchema, 'design.motion.durations', 'Duration', {
      keyExamples: ['base'],
    })

    expect(() => Schema.decodeSync(motion)({ Fast: '1ms' }, { onExcessProperty: 'error' })).toThrow(
      /design\.motion\.durations/
    )
    expect(() => decodeLadder({ Fast: '1rem' })).toThrow(/design\.spacing/)
  })
})

describe('DimensionValueSchema', () => {
  test.each([['0.25rem'], ['1px'], ['-0.5rem'], ['.5rem'], ['0px']])(
    'accepts %s',
    (value: string) => {
      expect(Schema.decodeSync(DimensionValueSchema)(value)).toBe(value)
    }
  )

  test.each([['1em'], ['5%'], ['clamp(1rem, 2vw, 3rem)'], ['16']])(
    'refuses %s — a ladder rung is a fixed, quotable length',
    (value: string) => {
      expect(() => Schema.decodeSync(DimensionValueSchema)(value)).toThrow()
    }
  )
})

describe('DurationValueSchema', () => {
  test.each([['0ms'], ['180ms'], ['1s'], ['0.3s']])('accepts %s', (value: string) => {
    expect(Schema.decodeSync(DurationValueSchema)(value)).toBe(value)
  })

  test.each([['180'], ['180 ms'], ['fast']])('refuses %s', (value: string) => {
    expect(() => Schema.decodeSync(DurationValueSchema)(value)).toThrow()
  })
})

describe('EasingValueSchema', () => {
  test.each([
    ['cubic-bezier(0.2, 0, 0, 1)'],
    ['steps(4, end)'],
    ['linear'],
    ['ease-in-out'],
    ['step-end'],
  ])('accepts %s', (value: string) => {
    expect(Schema.decodeSync(EasingValueSchema)(value)).toBe(value)
  })

  test.each([['snappy'], ['bezier(0,0,1,1)'], ['180ms']])('refuses %s', (value: string) => {
    expect(() => Schema.decodeSync(EasingValueSchema)(value)).toThrow()
  })
})
