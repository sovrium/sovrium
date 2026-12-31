/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveQrCode, resolveQrPayload } from './qr-code-resolver'

/**
 * The E2E specs pin what a rendered page CONTAINS. These pin the payload rule
 * itself, including the two shapes an E2E cannot reach: an oversized payload
 * (the encoder's only failure) and the both/neither cases the decode-time rule
 * normally makes unreachable.
 */
describe('resolveQrPayload', () => {
  test('encodes a link as a relative short URL carrying the QR marker', () => {
    // The marker is what makes `link-click-analytics.ts` record a `qr_scan` rather than a
    // `link_click`; without it a printed code is indistinguishable from a tweet.
    expect(resolveQrPayload({ link: 'event-checkin' })).toBe('/l/event-checkin?qr=1')
  })

  test('keeps the link payload RELATIVE and never resolves the slug', () => {
    // No origin and no link table are available at render time — and a slug that
    // resolves to nothing yet must still render.
    const payload = resolveQrPayload({ link: 'not-yet-minted' })
    expect(payload).toBe('/l/not-yet-minted?qr=1')
    expect(payload).not.toContain('http')
  })

  test('encodes an arbitrary value verbatim', () => {
    expect(resolveQrPayload({ value: 'https://example.com/anything' })).toBe(
      'https://example.com/anything'
    )
  })

  test('has nothing to encode when neither is declared', () => {
    expect(resolveQrPayload({})).toBeUndefined()
  })
})

describe('resolveQrCode', () => {
  test('emits an svg carrying a viewBox and a painted quiet zone', () => {
    const resolved = resolveQrCode({ value: 'https://example.com/anything' })

    expect(resolved.kind).toBe('encoded')
    if (resolved.kind !== 'encoded') return
    expect(resolved.svg).toContain('viewBox')
    // PAINTED, not transparent: a transparent symbol on a dark background is
    // unscannable, and that failure only shows on whichever page happens to be dark.
    expect(resolved.svg).toContain('<rect')
    expect(resolved.payload).toBe('https://example.com/anything')
  })

  test('expresses an explicit size as intrinsic width and height', () => {
    const resolved = resolveQrCode({ value: 'x', size: 240 })

    expect(resolved.kind).toBe('encoded')
    if (resolved.kind !== 'encoded') return
    expect(resolved.svg).toContain('width="240"')
    expect(resolved.svg).toContain('height="240"')
  })

  test('omits intrinsic dimensions when no size is given, leaving CSS to size it', () => {
    const resolved = resolveQrCode({ value: 'x' })

    expect(resolved.kind).toBe('encoded')
    if (resolved.kind !== 'encoded') return
    // Scoped to the OPENING TAG on purpose: the quiet-zone `<rect>` carries its
    // own `width`, so a whole-document search would pass for the wrong reason.
    const openingTag = resolved.svg.slice(0, resolved.svg.indexOf('>') + 1)
    expect(openingTag).not.toContain('width=')
    expect(openingTag).toContain('viewBox')
  })

  test('uses the accessible name as the svg title, not the payload', () => {
    const resolved = resolveQrCode({ link: 'event-checkin', title: 'Check-in code' })

    expect(resolved.kind).toBe('encoded')
    if (resolved.kind !== 'encoded') return
    expect(resolved.svg).toContain('<title>Check-in code</title>')
  })

  test('falls back to the payload as the title when no name is given', () => {
    // One default, in the encoder — a default in two places is one that drifts.
    const resolved = resolveQrCode({ value: 'https://example.com/anything' })

    expect(resolved.kind).toBe('encoded')
    if (resolved.kind !== 'encoded') return
    expect(resolved.svg).toContain('<title>https://example.com/anything</title>')
  })

  test('raising the ECC level changes the symbol', () => {
    // H spends ~30% of the symbol on recovery, so the same payload cannot encode
    // to the same matrix as M. Asserted as a difference rather than a byte count
    // because the point is that the level is HONOURED, not what it produces.
    const atM = resolveQrCode({ value: 'https://example.com/anything', ecc: 'M' })
    const atH = resolveQrCode({ value: 'https://example.com/anything', ecc: 'H' })

    expect(atM.kind).toBe('encoded')
    expect(atH.kind).toBe('encoded')
    if (atM.kind !== 'encoded' || atH.kind !== 'encoded') return
    expect(atH.svg).not.toBe(atM.svg)
  })

  test('reports an oversized payload as a value rather than throwing', () => {
    // The domain layer is throw-free, and a page must not 500 because one
    // component's string was too long. Past version-40 capacity at any level.
    const resolved = resolveQrCode({ value: 'a'.repeat(10_000) })

    expect(resolved.kind).toBe('failed')
    if (resolved.kind !== 'failed') return
    expect(resolved.errorCode).toBe('payload-too-large')
  })

  test('reports nothing-to-encode rather than encoding an empty symbol', () => {
    // Unreachable through a decoded config, but a scannable symbol for "" is the
    // one outcome worse than rendering none.
    expect(resolveQrCode({}).kind).toBe('nothing-to-encode')
  })
})
