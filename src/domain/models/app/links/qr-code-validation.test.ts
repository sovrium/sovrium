/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllQrCodePayloads } from './qr-code-validation'

describe('validateAllQrCodePayloads', () => {
  test('should pass an app with no pages', () => {
    expect(validateAllQrCodePayloads({})).toBe(true)
  })

  test('should pass a page tree containing no qr-code component', () => {
    expect(
      validateAllQrCodePayloads({
        pages: [{ components: [{ type: 'image' }, { type: 'text' }] }],
      })
    ).toBe(true)
  })

  test('should accept a link-only component', () => {
    expect(
      validateAllQrCodePayloads({
        pages: [{ components: [{ type: 'qr-code', link: 'event-checkin' }] }],
      })
    ).toBe(true)
  })

  test('should accept a value-only component', () => {
    expect(
      validateAllQrCodePayloads({
        pages: [{ components: [{ type: 'qr-code', value: 'https://example.com/anything' }] }],
      })
    ).toBe(true)
  })

  test('should reject a component declaring both link and value', () => {
    const result = validateAllQrCodePayloads({
      pages: [{ components: [{ type: 'qr-code', link: 'a', value: 'https://example.com' }] }],
    })
    expect(result).not.toBe(true)
    expect(result).toContain('mutually exclusive')
  })

  test('should reject a component declaring neither', () => {
    const result = validateAllQrCodePayloads({
      pages: [{ components: [{ type: 'qr-code' }] }],
    })
    expect(result).not.toBe(true)
    expect(result).toContain('nothing to encode')
  })

  test('should NOT reject a link naming a slug the config never declares', () => {
    // Unlike a `formRef` — forms being config-only, so a
    // dangling one is always an authoring error — a link may legitimately be
    // minted at runtime, and a poster is designed before the campaign exists
    // more often than the reverse.
    expect(
      validateAllQrCodePayloads({
        links: [{ slug: 'event-checkin', to: 'https://example.com/checkin' }],
        pages: [{ components: [{ type: 'qr-code', link: 'not-yet-minted' }] }],
      } as { readonly pages?: unknown })
    ).toBe(true)
  })

  test('should find a qr-code nested inside a container’s children', () => {
    // The walk must reach a component wherever it is nested; a rule that only
    // inspects top-level `components[]` passes every real page, which is the
    // failure mode worth pinning.
    const result = validateAllQrCodePayloads({
      pages: [
        {
          components: [
            { type: 'grid', children: [{ type: 'card', children: [{ type: 'qr-code' }] }] },
          ],
        },
      ],
    })
    expect(result).not.toBe(true)
    expect(result).toContain('nothing to encode')
  })

  test('should report the first offending component when several are wrong', () => {
    const result = validateAllQrCodePayloads({
      pages: [
        {
          components: [
            { type: 'qr-code', link: 'ok' },
            { type: 'qr-code', link: 'a', value: 'b' },
            { type: 'qr-code' },
          ],
        },
      ],
    })
    expect(result).toContain('mutually exclusive')
  })
})
