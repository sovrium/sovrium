/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  TYPE_SCALE_STEPS,
  TypeScaleSchema,
  TypeScaleStepSchema,
  TypeScaleStepsSchema,
} from './type-scale'

const decodeScale = (input: unknown) =>
  Schema.decodeUnknownSync(TypeScaleStepsSchema)(input, { onExcessProperty: 'error' })

const decodeTypeScale = (input: unknown) =>
  Schema.decodeUnknownSync(TypeScaleSchema)(input, { onExcessProperty: 'error' })

const decodeStep = (input: unknown) =>
  Schema.decodeUnknownSync(TypeScaleStepSchema)(input, { onExcessProperty: 'error' })

describe('TypeScaleStepSchema', () => {
  test('accepts a fully declared step', () => {
    expect(
      decodeStep({
        size: '3rem',
        lineHeight: 1.1,
        weight: 700,
        letterSpacing: '-0.02em',
        font: 'title',
      })
    ).toEqual({
      size: '3rem',
      lineHeight: 1.1,
      weight: 700,
      letterSpacing: '-0.02em',
      font: 'title',
    })
  })

  test('accepts a step declaring only a size — the rest inherit', () => {
    expect(decodeStep({ size: '1rem' })).toEqual({ size: '1rem' })
  })

  test('refuses a step with no size, because it names no size to render at', () => {
    expect(() => decodeStep({ lineHeight: 1.5 })).toThrow()
  })

  describe('size units track DTCG `dimension`, which permits only px and rem', () => {
    test.each(['3rem', '14px', '0.8125rem', '.5rem', '1.5px'])('accepts %p', (size) => {
      expect(decodeStep({ size }).size).toBe(size)
    })

    test.each([
      ['1.5em', 'em is not a DTCG dimension unit'],
      ['120%', 'percentages have no DTCG dimension form'],
      ['2vw', 'viewport units have no DTCG dimension form'],
      ['clamp(1rem, 2vw, 3rem)', 'fluid type is a layout technique, not a scale step'],
      ['16', 'a bare number names no unit'],
      ['large', 'a keyword is not a measurement'],
    ])('refuses %p — %s', (size) => {
      expect(() => decodeStep({ size })).toThrow()
    })

    test('the refusal explains what to write instead, rather than restating the pattern', () => {
      expect(() => decodeStep({ size: 'clamp(1rem, 2vw, 3rem)' })).toThrow(/px.*rem/s)
    })
  })

  describe('lineHeight is a UNITLESS NUMBER, per DTCG', () => {
    test('accepts a ratio', () => {
      expect(decodeStep({ size: '1rem', lineHeight: 1.6 }).lineHeight).toBe(1.6)
    })

    test('refuses a string, even a numeric one — the predecessor field was a free string', () => {
      expect(() => decodeStep({ size: '1rem', lineHeight: '1.6' })).toThrow()
    })

    test('refuses a fixed leading such as `24px`, which DTCG has no form for', () => {
      expect(() => decodeStep({ size: '1rem', lineHeight: '24px' })).toThrow()
    })

    test('refuses zero and negatives — a non-positive leading collapses the line box', () => {
      expect(() => decodeStep({ size: '1rem', lineHeight: 0 })).toThrow()
      expect(() => decodeStep({ size: '1rem', lineHeight: -1 })).toThrow()
    })
  })

  describe('weight reuses the theme ladder rather than restating it', () => {
    test.each([100, 400, 700, 900])('accepts %p', (weight) => {
      expect(decodeStep({ size: '1rem', weight }).weight).toBe(weight as never)
    })

    test.each([50, 450, 1000, 0])('refuses %p, which is off the 100–900 ladder', (weight) => {
      expect(() => decodeStep({ size: '1rem', weight })).toThrow()
    })
  })

  describe('letterSpacing additionally permits `em`, which DTCG does not', () => {
    test.each(['-0.02em', '0.08em', '0.5px', '0.01rem'])('accepts %p', (letterSpacing) => {
      expect(decodeStep({ size: '1rem', letterSpacing }).letterSpacing).toBe(letterSpacing)
    })

    test('refuses a unit no CSS tracking value uses', () => {
      expect(() => decodeStep({ size: '1rem', letterSpacing: '2vw' })).toThrow()
    })
  })
})

describe('TypeScaleStepsSchema', () => {
  test('every step is optional — a two-step scale is a real scale', () => {
    expect(decodeScale({ h1: { size: '3rem' }, body: { size: '1rem' } })).toEqual({
      h1: { size: '3rem' },
      body: { size: '1rem' },
    })
  })

  test('an empty scale decodes to an empty object', () => {
    expect(decodeScale({})).toEqual({})
  })

  /**
   * THE REASON THIS IS A STRUCT AND NOT A RECORD.
   *
   * Effect v4's `Schema.Record` silently DROPS an entry whose KEY fails the key
   * schema — no error under any option. A `Record`-based type scale would
   * accept `h7`, discard it, and report `Valid configuration`, leaving the
   * author with a step that simply is not there and nothing anywhere naming it.
   *
   * A Struct cannot express that failure: the unknown key is an excess property
   * and is refused BY NAME. This test is the guard on that property, so a future
   * refactor to a `Record` (for "flexibility") fails loudly here.
   */
  test('a mistyped step name is REFUSED and named, never silently dropped', () => {
    expect(() => decodeScale({ h7: { size: '3rem' } })).toThrow(/h7/)
  })

  test('there is exactly ONE position for a rung — the flat form is refused', () => {
    // A rung declared at the top level of `typeScale` is an excess property, refused by name, and
    // the refusal reporter turns it into the migration message naming `steps`.
    expect(() => decodeTypeScale({ h1: { size: '3rem' } })).toThrow(/h1/)
    expect(decodeTypeScale({ steps: { h1: { size: '3rem' } } })).toEqual({
      steps: { h1: { size: '3rem' } },
    })
  })

  test('families and steps are the only two members', () => {
    expect(Object.keys(TypeScaleSchema.fields)).toEqual(['families', 'steps'])
  })

  test('a mistyped step name does not survive as a dropped key', () => {
    let decoded: unknown
    try {
      decoded = decodeScale({ h1: { size: '3rem' }, bodySmal: { size: '0.9rem' } })
    } catch {
      decoded = 'refused'
    }
    // The point is that the two outcomes are distinguishable at all: a Record
    // would have produced `{ h1: … }` here, indistinguishable from a config
    // that never mentioned the second step.
    expect(decoded).toBe('refused')
  })
})

describe('TYPE_SCALE_STEPS', () => {
  test('is the STEP Struct field order, so it cannot drift from the ladder', () => {
    expect(TYPE_SCALE_STEPS).toEqual(Object.keys(TypeScaleStepsSchema.fields) as never)
  })

  test('is NOT taken from `TypeScaleSchema`, which holds families and steps', () => {
    // The CSS generator indexes `typeScale[step]` for every entry of this list.
    // Deriving it from the outer Struct would put `families` and `steps` in it,
    // and the generator would emit `--text-families` from a record of font faces.
    expect(Object.keys(TypeScaleSchema.fields)).toContain('families')
    expect(Object.keys(TypeScaleSchema.fields)).toContain('steps')
    expect(TYPE_SCALE_STEPS).not.toContain('families' as never)
    expect(TYPE_SCALE_STEPS).not.toContain('steps' as never)
  })

  test('runs largest to smallest — three consumers render the ladder from this', () => {
    expect(TYPE_SCALE_STEPS).toEqual([
      'display',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'lead',
      'body',
      'bodySmall',
      'caption',
      'overline',
    ] as never)
  })

  test('lists every step exactly once', () => {
    expect(new Set(TYPE_SCALE_STEPS).size).toBe(TYPE_SCALE_STEPS.length)
  })
})
