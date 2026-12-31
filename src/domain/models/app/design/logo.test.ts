/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LogoSchema } from './logo'

const decode = (input: unknown) =>
  Schema.decodeUnknownSync(LogoSchema)(input, { onExcessProperty: 'error' })

const withSrc = (src: string) => ({ src, alt: 'Acme' })

describe('LogoSchema', () => {
  test('accepts a fully declared mark', () => {
    expect(
      decode({
        src: '/logos/wordmark-dark.svg',
        srcDark: '/logos/wordmark-light.svg',
        alt: 'Acme',
        clearSpace: 'Leave clear space equal to the height of the mark on all four sides.',
        minWidth: '96px',
        misuse: ['Never re-colour the mark.'],
      })
    ).toMatchObject({ src: '/logos/wordmark-dark.svg', alt: 'Acme' })
  })

  test('accepts the minimum: a resolvable file and an accessible name', () => {
    expect(decode(withSrc('/logo.svg'))).toEqual({ src: '/logo.svg', alt: 'Acme' })
  })

  describe('the asset-location rule', () => {
    test.each([
      ['/logos/wordmark.svg', 'root-relative — the form the repo already uses'],
      ['/api/buckets/default/files/brand/mark.svg', 'a bucket object, which is also root-relative'],
      ['https://cdn.example.com/wordmark.svg', 'an absolute https URL'],
    ])('accepts %p (%s)', (src) => {
      expect(decode(withSrc(src)).src).toBe(src)
    })

    test.each([
      [
        'wordmark.svg',
        'bare relative — resolves against the current page, so it 404s on nested routes',
      ],
      ['./logos/wordmark.svg', 'explicitly relative, same failure'],
      ['../logos/wordmark.svg', 'parent-relative, same failure'],
      ['http://cdn.example.com/w.svg', 'mixed content: an https app blocks it silently'],
      ['//cdn.example.com/w.svg', 'protocol-relative inherits http on an http page'],
      ['data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'inlined bytes — eco rule R1'],
      ['', 'empty'],
    ])('refuses %p (%s)', (src) => {
      expect(() => decode(withSrc(src))).toThrow()
    })

    test('the refusal names both accepted forms rather than printing a regex', () => {
      expect(() => decode(withSrc('wordmark.svg'))).toThrow(/root-relative.*https/s)
    })

    test('`srcDark` is held to the same rule as `src`', () => {
      expect(() => decode({ ...withSrc('/a.svg'), srcDark: 'b.svg' })).toThrow()
    })
  })

  describe('alt', () => {
    test('is required — a mark with no accessible name reaches a screen reader as nothing', () => {
      expect(() => decode({ src: '/logo.svg' })).toThrow()
    })

    test('refuses an empty string, which is the same absence spelled differently', () => {
      expect(() => decode({ src: '/logo.svg', alt: '' })).toThrow()
    })
  })

  describe('minWidth is a dimension, unlike clearSpace which is prose', () => {
    test.each(['96px', '6rem', '0.5rem'])('accepts %p', (minWidth) => {
      expect(decode({ ...withSrc('/a.svg'), minWidth }).minWidth).toBe(minWidth)
    })

    test.each(['96', 'small', '10%', '-4px'])('refuses %p', (minWidth) => {
      expect(() => decode({ ...withSrc('/a.svg'), minWidth })).toThrow()
    })

    test('clearSpace stays prose, because a charter states it relative to the mark', () => {
      const rule = 'Leave clear space equal to the height of the S on all four sides.'
      expect(decode({ ...withSrc('/a.svg'), clearSpace: rule }).clearSpace).toBe(rule)
    })
  })

  describe('misuse', () => {
    test('carries the rules in the order they were written', () => {
      const misuse = ['Never re-colour the mark.', 'Never stretch or rotate it.']
      expect(decode({ ...withSrc('/a.svg'), misuse }).misuse).toEqual(misuse)
    })

    test('refuses a blank rule, which reaches the charter as an empty bullet', () => {
      expect(() => decode({ ...withSrc('/a.svg'), misuse: ['Never re-colour it.', ''] })).toThrow()
    })
  })

  test('refuses an unknown field rather than silently ignoring it', () => {
    expect(() => decode({ ...withSrc('/a.svg'), srcLight: '/b.svg' })).toThrow(/srcLight/)
  })
})
