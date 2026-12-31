/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ColorValueSchema, DesignColorsSchema, DesignDarkColorsSchema } from './colors'
import { RampValueSchema, RAMP_STEPS } from './ramps'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignColorsSchema)(input, { onExcessProperty: 'error' })

describe('DesignColorsSchema', () => {
  test('round-trips a palette in every admitted literal format', () => {
    const palette = {
      primary: '#3b5bdb',
      'primary-hover': '#364fc7aa',
      'text-muted': 'oklch(0.56 0 0)',
      surface: 'rgb(255, 255, 255)',
    }

    expect(decode(palette)).toEqual(palette)
  })

  test('refuses a REFERENCE, which nothing reading a config can resolve (ADR-032)', () => {
    expect(() => decode({ primary: 'var(--primary)' })).toThrow()
    expect(() => decode({ primary: 'color-mix(in oklch, #fff, #000)' })).toThrow()
  })

  test('the palette key space is NOT the ramp step space — why a one-step ramp was refused', () => {
    // A palette token has no lightness rung to be filed under: `RampSchema` is
    // closed over the eleven steps below, and every candidate for a one-step
    // ramp is an invention. `primary` is not a ramp step name, and it is a
    // perfectly ordinary palette key.
    expect(RAMP_STEPS).not.toContain('primary')
    expect(decode({ primary: '#3b5bdb' })).toEqual({ primary: '#3b5bdb' })
  })

  test('NAMES a malformed key rather than dropping it', () => {
    // A record keyed on a CHECKED `Schema.String` DROPS an entry whose key
    // fails, so `{ Primary: '#3b5bdb' }` would decode to `{}` with no error and
    // no colour. This record asserts the same grammar at the RECORD level,
    // where the key survives to be named.
    expect(() => decode({ Primary: '#3b5bdb' })).toThrow(/Primary/)
  })

  test('darkColors mirrors the same shape, so an override keys identically', () => {
    const dark = { primary: '#748ffc' }

    expect(Schema.decodeSync(DesignDarkColorsSchema)(dark)).toEqual(dark)
    expect(decode(dark)).toEqual(dark)
  })

  test('darkColors names a malformed key too — one grammar, both palettes', () => {
    expect(() => Schema.decodeSync(DesignDarkColorsSchema)({ Primary: '#748ffc' })).toThrow(
      /design\.darkColors/
    )
  })
})

const accepts = (value: string): boolean =>
  Schema.decodeExit(ColorValueSchema)(value)._tag === 'Success'

describe('ColorValueSchema: exactly one colour', () => {
  test.each([
    '#3b5bdb',
    '#3b5bdbcc',
    'rgb(255, 255, 255)',
    'rgb(0 0 0 / 0.5)',
    'rgba(0, 0, 0, 0.1)',
    'hsl(210, 100%, 50%)',
    'hsla(210 100% 50% / 50%)',
    'hsl(210deg 100% 50%)',
    'oklch(0.56 0.12 250)',
    'oklch(0.985 0 0)',
    'oklch(1 0 0 / 10%)',
    'oklch(0.7 none 250)',
  ])('accepts %s', (value) => {
    expect(accepts(value)).toBe(true)
  })

  test.each([
    // A trailing url(): every visitor's browser would fetch it
    'rgb(0 0 0) url(https://tracker.example/pixel.png)',
    'oklch(0.56 0.12 250) url(https://tracker.example/pixel.png)',
    // A second declaration smuggled after the colour
    'oklch(0.5 0.1 250); background: red',
    'rgb(0 0 0);color:red',
    // A url() or a nested function inside the call
    'rgb(url(https://tracker.example/pixel.png))',
    'oklch(var(--l) 0 0)',
    'rgb(calc(10 + 5) 0 0)',
    // A quote, a brace or a colon inside the arguments
    'rgb("0" 0 0)',
    'rgb(0 0 0 } body { color: red)',
    'hsl(0:0)',
    // An unclosed call, and anything after the closing parenthesis
    'hsl(0 0% 0%',
    'rgb(0 0 0) ',
    ' rgb(0 0 0)',
    'rgb(0 0 0)rgb(1 1 1)',
    // Hex with a tail
    '#3b5bdb url(https://tracker.example/pixel.png)',
    '#3b5bdbzz',
  ])('refuses %s', (value) => {
    expect(accepts(value)).toBe(false)
  })

  test('the palette, the dark palette and a ramp step all refuse a trailing url()', () => {
    const leak = 'rgb(0 0 0) url(https://tracker.example/pixel.png)'

    expect(() => decode({ primary: leak })).toThrow(/exactly one colour/)
    expect(() => Schema.decodeSync(DesignDarkColorsSchema)({ primary: leak })).toThrow(
      /exactly one colour/
    )
    expect(Schema.decodeExit(RampValueSchema)(leak)._tag).toBe('Failure')
  })

  test('a ramp REFERENCE still decodes beside the tightened literal', () => {
    expect(Schema.decodeSync(RampValueSchema)('neutral-200')).toBe('neutral-200')
  })
})
