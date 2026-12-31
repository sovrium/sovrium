/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SwatchTypeLiteral, swatchFields } from './swatch'

const decode = Schema.decodeUnknownSync(Schema.Struct(swatchFields))

describe('SwatchTypeLiteral', () => {
  test('decodes "swatch"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(SwatchTypeLiteral)('swatch')).toBe('swatch')
  })

  test('rejects the retired name `token-swatch`', () => {
    // `token-swatch` is retired, and `retired-types.ts` answers an author who
    // writes it with a migration naming this type. What is pinned here is the
    // half that table cannot state: the literal itself does not decode, so the
    // old name cannot reach a renderer through this branch.
    expect(() => Schema.decodeUnknownSync(SwatchTypeLiteral)('token-swatch')).toThrow()
  })
})

describe('swatchFields: the colour variant', () => {
  test('needs only a token', () => {
    expect(decode({ token: '--primary' }).token).toBe('--primary')
  })

  test('refuses an empty token, which would paint nothing and say nothing', () => {
    expect(() => decode({ token: '' })).toThrow()
  })

  test('refuses a missing token', () => {
    expect(() => decode({ label: 'Primary' })).toThrow()
  })

  test('carries the notation and contrast keys', () => {
    const decoded = decode({
      token: 'neutral-500',
      label: 'Neutral 500',
      source: 'cascade',
      showHex: true,
      showOklch: true,
      contrastAgainst: '--background',
    })
    expect(decoded.source).toBe('cascade')
    expect(decoded.showHex).toBe(true)
    expect(decoded.contrastAgainst).toBe('--background')
  })

  test('refuses a source outside the two the renderer implements', () => {
    expect(() => decode({ token: 'x', source: 'runtime' })).toThrow()
  })
})

describe('swatchFields: the curve variant', () => {
  test('accepts a bezier literal, which a colour token may not be', () => {
    const decoded = decode({
      variant: 'curve',
      token: 'cubic-bezier(0.4, 0, 0.2, 1)',
      showValue: true,
      size: 96,
    })
    expect(decoded.variant).toBe('curve')
    expect(decoded.size).toBe(96)
  })

  test('refuses a non-positive plot size', () => {
    expect(() => decode({ variant: 'curve', token: 'enter', size: 0 })).toThrow()
    expect(() => decode({ variant: 'curve', token: 'enter', size: -1 })).toThrow()
  })

  test('refuses a variant outside the vocabulary', () => {
    expect(() => decode({ token: 'x', variant: 'gradient' })).toThrow()
  })

  test('the two key sets are INERT under the other variant, not refused', () => {
    // One open struct, and `buildComponentUnion` has no per-branch refinement
    // hook — so "only under this variant" is not expressible in the schema and
    // is a render-time reading instead. A decode of the union must succeed, or
    // the documented inertness would be a lie.
    expect(() => decode({ variant: 'curve', token: 'enter', showHex: true })).not.toThrow()
    expect(() => decode({ token: '--primary', showValue: true, size: 64 })).not.toThrow()
  })
})
