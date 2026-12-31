/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  MarqueeDirectionSchema,
  MarqueeGapSchema,
  MarqueeTypeLiteral,
  marqueeFields,
} from './marquee'

describe('MarqueeTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(MarqueeTypeLiteral)

  test('should accept "marquee"', () => {
    expect(decode('marquee')).toBe('marquee')
  })

  test('should reject other values', () => {
    expect(() => decode('carousel')).toThrow()
    expect(() => decode('ticker')).toThrow()
  })
})

describe('MarqueeDirectionSchema', () => {
  const decode = Schema.decodeUnknownSync(MarqueeDirectionSchema)

  test('should accept all four axis directions', () => {
    expect(decode('left')).toBe('left')
    expect(decode('right')).toBe('right')
    expect(decode('up')).toBe('up')
    expect(decode('down')).toBe('down')
  })

  test('should reject orientation words that are not directions', () => {
    // `horizontal`/`vertical` name an AXIS, not a direction — a marquee needs to
    // know which way along the axis it travels.
    expect(() => decode('horizontal')).toThrow()
    expect(() => decode('vertical')).toThrow()
  })
})

describe('MarqueeGapSchema', () => {
  const decode = Schema.decodeUnknownSync(MarqueeGapSchema)

  test('should accept a bare zero and unit-suffixed lengths', () => {
    expect(decode('0')).toBe('0')
    expect(decode('24px')).toBe('24px')
    expect(decode('2rem')).toBe('2rem')
    expect(decode('1.5em')).toBe('1.5em')
    expect(decode('10%')).toBe('10%')
  })

  test('should reject a number without a unit', () => {
    // A unitless '24' would emit `gap: 24` — invalid CSS that silently collapses
    // the gap to nothing.
    expect(() => decode('24')).toThrow()
  })

  test('should reject values that could inject CSS', () => {
    // The gap is interpolated into a custom property, so anything that can close
    // a declaration or open a new one has to be refused at the schema boundary.
    expect(() => decode('2rem; background: red')).toThrow()
    expect(() => decode('calc(100% - 1px)')).toThrow()
    expect(() => decode('red')).toThrow()
  })
})

describe('marqueeFields', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(marqueeFields))

  test('should expose every marquee-specific field at the top level', () => {
    // These MUST be top-level siblings of `props`: `props` is an open record
    // where any key validates, so a field declared there is silently inert.
    expect(marqueeFields.marqueeDirection).toBeDefined()
    expect(marqueeFields.marqueeSpeed).toBeDefined()
    expect(marqueeFields.marqueeGap).toBeDefined()
    expect(marqueeFields.pauseOnHover).toBeDefined()
    expect(marqueeFields.marqueeFade).toBeDefined()
    expect(marqueeFields.pauseControl).toBeDefined()
  })

  test('should decode a fully configured marquee', () => {
    const decoded = decode({
      marqueeDirection: 'left',
      marqueeSpeed: 40,
      marqueeGap: '2rem',
      pauseOnHover: true,
      marqueeFade: true,
      pauseControl: true,
    })

    expect(decoded.marqueeDirection).toBe('left')
    expect(decoded.marqueeSpeed).toBe(40)
    expect(decoded.marqueeGap).toBe('2rem')
    expect(decoded.pauseOnHover).toBe(true)
    expect(decoded.marqueeFade).toBe(true)
    expect(decoded.pauseControl).toBe(true)
  })

  test('should decode a marquee with no marquee-specific fields set', () => {
    // Every field is optional: a bare `{ type: 'marquee', children: [...] }`
    // must be valid, with the renderer supplying the defaults.
    const decoded = decode({})

    expect(decoded.marqueeDirection).toBeUndefined()
    expect(decoded.marqueeSpeed).toBeUndefined()
  })

  test('should reject a non-positive marqueeSpeed', () => {
    // A zero or negative duration would either freeze the track or run it
    // backwards at infinite speed.
    expect(() => decode({ marqueeSpeed: 0 })).toThrow()
    expect(() => decode({ marqueeSpeed: -20 })).toThrow()
  })

  test('should accept a fractional marqueeSpeed', () => {
    // Speed is in SECONDS, so sub-second loops are legitimate for short tracks.
    expect(decode({ marqueeSpeed: 0.5 }).marqueeSpeed).toBe(0.5)
  })

  test('should inherit the shared core, interaction, responsive, and visibility modules', () => {
    // A display container gets the same module set, so a
    // marquee can carry `props`, per-breakpoint `responsive` overrides,
    // conditional `visibility`, and an `interactions` block (an entrance fade on
    // the band itself does not collide with the track's own infinite loop —
    // interactions apply to the component root, the loop to the inner track).
    expect(marqueeFields.props).toBeDefined()
    expect(marqueeFields.interactions).toBeDefined()
    expect(marqueeFields.responsive).toBeDefined()
    expect(marqueeFields.visibility).toBeDefined()
  })
})
