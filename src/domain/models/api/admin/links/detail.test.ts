/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminLinkDetailResponseSchema, adminLinkTargetSchema, adminLinkUtmSchema } from './detail'

const DETAIL = {
  link: {
    slug: 'spring-promo',
    shortUrl: '/l/spring-promo',
    destination: 'https://example.com/pricing',
    title: 'Spring promo',
    tags: ['q3-launch'],
    source: 'db' as const,
    state: 'active' as const,
    validFrom: null,
    validUntil: null,
    maxClicks: null,
    clicks: 37,
    _admin: { lastModifiedBy: null, deletedAt: null },
    targets: [{ index: 0, to: 'https://example.com/pricing', weight: 1 }],
    utm: { source: 'linkedin', medium: 'social', campaign: 'q3', content: null, term: null },
    notes: 'Retire once the Q4 page ships.',
    expiredTo: null,
    qrUrl: '/l/spring-promo.svg',
  },
}

describe('adminLinkTargetSchema', () => {
  test('should carry the attribution index recorded on every click event', () => {
    // GIVEN: `targetIndex` is written even for a single-destination link, so an
    // A/B report added later can read back through data that predates it
    expect(decodeOrThrow(adminLinkTargetSchema)({ index: 0, to: '/a', weight: 1 }).index).toBe(0)
  })

  test('should reject a zero or negative weight', () => {
    // GIVEN: weight 0 would silently remove a target from the rotation while
    // still appearing in the list an operator is reading
    expect(() => decodeOrThrow(adminLinkTargetSchema)({ index: 0, to: '/a', weight: 0 })).toThrow()
  })

  test('should report a materialised weight rather than leaving it absent', () => {
    // GIVEN: the config default lives in the resolver, but the console must show
    // the weight actually in effect — an empty cell would read as "no weight"
    expect(() => decodeOrThrow(adminLinkTargetSchema)({ index: 0, to: '/a' })).toThrow()
  })
})

describe('adminLinkUtmSchema', () => {
  test('should require every parameter as an explicit null rather than an absent key', () => {
    // GIVEN: the console renders a fixed set of rows. A missing key and an unset
    // key would render differently for no reason an operator could explain.
    expect(() => decodeOrThrow(adminLinkUtmSchema)({ source: 'linkedin' })).toThrow()
  })

  test('should accept a fully null block', () => {
    const parsed = decodeOrThrow(adminLinkUtmSchema)({
      source: null,
      medium: null,
      campaign: null,
      content: null,
      term: null,
    })
    expect(parsed.source).toBeNull()
  })
})

describe('adminLinkDetailResponseSchema', () => {
  test('should accept a link declared with the single-destination shorthand as a one-element list', () => {
    // GIVEN: `to` and `targets` are normalised through one helper, so the detail
    // endpoint reports the same shape either way — a consumer never branches
    const parsed = decodeOrThrow(adminLinkDetailResponseSchema)(DETAIL)
    expect(parsed.link.targets).toHaveLength(1)
    expect(parsed.link.targets[0]?.index).toBe(0)
  })

  test('should reject a link with no targets at all', () => {
    // GIVEN: a link that resolves to nothing is not a link
    const empty = { link: { ...DETAIL.link, targets: [] } }
    expect(() => decodeOrThrow(adminLinkDetailResponseSchema)(empty)).toThrow()
  })

  test('should expose where the QR image is served', () => {
    // GIVEN: the console previews and offers the QR for download, and the image
    // route is public — so the payload names it rather than the client rebuilding it
    expect(decodeOrThrow(adminLinkDetailResponseSchema)(DETAIL).link.qrUrl).toBe(
      '/l/spring-promo.svg'
    )
  })

  test('should never carry a password, even when one is handed in', () => {
    // GIVEN: the links-are-records design — redaction is server-side, before serialisation. Masking
    // in the UI is not redaction: the payload is the boundary the operator's
    // browser, proxy and error tracker all see.
    const withSecret = { link: { ...DETAIL.link, password: 'hunter2' } }
    const parsed = decodeOrThrow(adminLinkDetailResponseSchema)(withSecret)
    expect(parsed.link).not.toHaveProperty('password')
  })

  test('should distinguish a 410 fallback from none', () => {
    // GIVEN: expiredTo null means the link answers 410 Gone; a value means it
    // redirects instead — the difference matters for anything already printed
    expect(decodeOrThrow(adminLinkDetailResponseSchema)(DETAIL).link.expiredTo).toBeNull()
    const withFallback = {
      link: { ...DETAIL.link, expiredTo: 'https://example.com/ended' },
    }
    expect(decodeOrThrow(adminLinkDetailResponseSchema)(withFallback).link.expiredTo).toBe(
      'https://example.com/ended'
    )
  })
})
