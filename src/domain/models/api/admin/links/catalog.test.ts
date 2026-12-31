/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  adminLinkSchema,
  adminLinksListQuerySchema,
  adminLinksListResponseSchema,
  linkSourceSchema,
  linkStateSchema,
} from './catalog'

const ADMIN_ENVELOPE = { lastModifiedBy: null, deletedAt: null }

const ROW = {
  slug: 'spring-promo',
  shortUrl: '/l/spring-promo',
  destination: 'https://example.com/pricing',
  title: 'Spring promo',
  tags: ['q3-launch'],
  source: 'config' as const,
  state: 'active' as const,
  validFrom: null,
  validUntil: '2026-08-31T23:59:59.000Z',
  maxClicks: 5000,
  clicks: 1284,
  _admin: ADMIN_ENVELOPE,
}

describe('linkSourceSchema', () => {
  test.each(['config', 'db'])('should accept the source %p', (source) => {
    expect(decodeOrThrow(linkSourceSchema)(source)).toBe(source)
  })

  test('should reject an unknown source', () => {
    // GIVEN: the console gates its Edit and Delete affordances on this value, so
    // an unrecognised source would paint controls the backend then refuses
    expect(() => decodeOrThrow(linkSourceSchema)('yaml')).toThrow()
  })
})

describe('linkStateSchema', () => {
  test.each(['active', 'disabled', 'scheduled', 'expired', 'exhausted', 'archived'])(
    'should accept the state %p',
    (state) => {
      expect(decodeOrThrow(linkStateSchema)(state)).toBe(state)
    }
  )

  test('should distinguish scheduled from expired rather than collapsing both to inactive', () => {
    // GIVEN: an operator reading "inactive" cannot tell a link that has not
    // started from one that has finished — and the two call for opposite actions
    expect(decodeOrThrow(linkStateSchema)('scheduled')).toBe('scheduled')
    expect(decodeOrThrow(linkStateSchema)('expired')).toBe('expired')
  })
})

describe('adminLinkSchema', () => {
  describe('Valid rows', () => {
    test('should accept a fully populated config-declared row', () => {
      expect(decodeOrThrow(adminLinkSchema)(ROW)).toMatchObject({
        slug: 'spring-promo',
        source: 'config',
      })
    })

    test('should accept null for every unbounded field', () => {
      // GIVEN: an uncapped, unscheduled, untitled link — the common case
      const row = { ...ROW, title: null, validFrom: null, validUntil: null, maxClicks: null }
      expect(decodeOrThrow(adminLinkSchema)(row).maxClicks).toBeNull()
    })

    test('should carry a precomputed shortUrl the grid can render directly', () => {
      // GIVEN: the data-table has no template formatter, so a cell showing the
      // link's own address has to arrive ready to print
      expect(decodeOrThrow(adminLinkSchema)(ROW).shortUrl).toBe('/l/spring-promo')
    })
  })

  describe('Invalid rows', () => {
    test('should reject a row missing the admin envelope', () => {
      const { _admin: _omitted, ...withoutEnvelope } = ROW
      expect(() => decodeOrThrow(adminLinkSchema)(withoutEnvelope)).toThrow()
    })

    test('should reject a non-positive maxClicks', () => {
      expect(() => decodeOrThrow(adminLinkSchema)({ ...ROW, maxClicks: 0 })).toThrow()
    })

    test('should reject a non-ISO validUntil', () => {
      expect(() => decodeOrThrow(adminLinkSchema)({ ...ROW, validUntil: 'next tuesday' })).toThrow()
    })

    test('should strip a password if one is ever handed to it', () => {
      // GIVEN: the links-are-records design makes redaction a CONDITION of the console's
      // authorisation, not an implementation detail. Decoding strips unknown
      // keys by default, so a handler that accidentally spread a database row through
      // this schema cannot leak credential material into the payload.
      const parsed = decodeOrThrow(adminLinkSchema)({
        ...ROW,
        password: 'hunter2',
        passwordHash: 'abc',
      })
      expect(parsed).not.toHaveProperty('password')
      expect(parsed).not.toHaveProperty('passwordHash')
    })
  })
})

describe('adminLinksListQuerySchema', () => {
  test('should default include_archived to false so tombstones stay out of the primary view', () => {
    expect(decodeOrThrow(adminLinksListQuerySchema)({}).include_archived).toBe(false)
  })

  test('should coerce include_archived from its query-string form', () => {
    // GIVEN: URL query parameters arrive as strings
    expect(
      decodeOrThrow(adminLinksListQuerySchema)({ include_archived: 'true' }).include_archived
    ).toBe(true)
  })

  test('should accept the narrowing filters the console offers', () => {
    const parsed = decodeOrThrow(adminLinksListQuerySchema)({
      q: 'sale',
      tag: 'q3-launch',
      source: 'db',
      state: 'active',
    })
    expect(parsed).toMatchObject({ q: 'sale', tag: 'q3-launch', source: 'db', state: 'active' })
  })

  test('should accept the window the clicks count over, and leave it unset by default', () => {
    // GIVEN: the console's period rail passes the window's two bounds
    const parsed = decodeOrThrow(adminLinksListQuerySchema)({
      from: '2026-09-08T12:00:00.000Z',
      to: '2026-09-15T12:00:00.000Z',
    })
    expect(parsed).toMatchObject({
      from: '2026-09-08T12:00:00.000Z',
      to: '2026-09-15T12:00:00.000Z',
    })
    const bare = decodeOrThrow(adminLinksListQuerySchema)({})
    expect(bare.from).toBeUndefined()
    expect(bare.to).toBeUndefined()
  })
})

describe('adminLinksListResponseSchema', () => {
  test('should place items at the TOP LEVEL so the generic grid can bind them', () => {
    // GIVEN: the data-table island reads json[rowsKey] as a plain key, never a
    // dotted path — a nested envelope would silently bind to nothing
    const parsed = decodeOrThrow(adminLinksListResponseSchema)({
      items: [ROW],
      nextCursor: null,
      total: 1,
      appliedQuery: null,
    })
    expect(Array.isArray(parsed.items)).toBe(true)
    expect(parsed.items[0]?.slug).toBe('spring-promo')
  })

  test('should echo the applied query so the grid does not re-filter its page', () => {
    // GIVEN: narrowing happens server-side. A client that re-filtered the page it
    // was handed would hide matches that live on the next one.
    const parsed = decodeOrThrow(adminLinksListResponseSchema)({
      items: [ROW],
      nextCursor: null,
      total: 12,
      appliedQuery: 'promo',
    })
    expect(parsed.appliedQuery).toBe('promo')
    expect(parsed.total).toBe(12)
  })

  test('should require total to be the count across ALL pages, not the page length', () => {
    // GIVEN: total is what the console reports as "N links"; equating it with the
    // page length would understate every population larger than one page
    const parsed = decodeOrThrow(adminLinksListResponseSchema)({
      items: [ROW],
      nextCursor: 'opaque',
      total: 240,
      appliedQuery: null,
    })
    expect(parsed.total).toBeGreaterThan(parsed.items.length)
  })
})

describe('adminLinkSchema — 30-day clicks', () => {
  test('should carry a click count, 0 for an unclicked link', () => {
    expect(decodeOrThrow(adminLinkSchema)({ ...ROW, clicks: 0 }).clicks).toBe(0)
  })

  test('should refuse a negative or fractional count, and a missing one', () => {
    expect(() => decodeOrThrow(adminLinkSchema)({ ...ROW, clicks: -1 })).toThrow()
    expect(() => decodeOrThrow(adminLinkSchema)({ ...ROW, clicks: 1.5 })).toThrow()
    const { clicks: _c, ...withoutClicks } = ROW
    expect(() => decodeOrThrow(adminLinkSchema)(withoutClicks)).toThrow()
  })
})
