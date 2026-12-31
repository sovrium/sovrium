/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the pair map's `crop` and `pad` keys: how they parse, what
 * they refuse, and how each side of a capture and of G3 receives them.
 */

import { describe, expect, test } from 'bun:test'
import { manifestExtras, targetsFromPairMap } from './capture-targets'
import { cropOf } from './structure-template'
import { NO_PAD, parseCrop, parsePad, parsePairEntry } from './template-mode'

const PAIR = { board: 'LandingPageHome.dc.html', frame: 2, route: '/en/', viewport: [1278, 758] }

describe('parseCrop', () => {
  test('a string crops the live side only', () => {
    expect(parseCrop('c', '#demo')).toEqual({ live: '#demo' })
  })
  test('an object crops both sides', () => {
    expect(parseCrop('c', { live: '#demo', board: 'section.cta' })).toEqual({
      live: '#demo',
      board: 'section.cta',
    })
  })
  test('absent is no crop', () => {
    expect(parseCrop('c', undefined)).toBeUndefined()
  })
  test('refuses what it cannot use', () => {
    expect(() => parseCrop('c', '')).toThrow(/`c`.*crop/)
    expect(() => parseCrop('c', { board: 'x' })).toThrow(/crop\.live/)
    expect(() => parseCrop('c', { live: '#demo', frame: 'x' })).toThrow(/crop\.frame/)
    expect(() => parseCrop('c', 3)).toThrow(/crop/)
  })
})

describe('parsePad', () => {
  test('one number pads every side; four pad each', () => {
    expect(parsePad('c', 8, true)).toEqual({ top: 8, right: 8, bottom: 8, left: 8 })
    expect(parsePad('c', [1, 2, 3, 4], true)).toEqual({ top: 1, right: 2, bottom: 3, left: 4 })
  })
  test('refuses a pad without a crop, a negative side, and a wrong shape', () => {
    expect(() => parsePad('c', 8, false)).toThrow(/needs a `crop`/)
    expect(() => parsePad('c', -1, true)).toThrow(/pad/)
    expect(() => parsePad('c', [1, 2], true)).toThrow(/top, right, bottom, left/)
  })
})

describe('parsePairEntry — crop', () => {
  test('carries crop and pad', () => {
    const pair = parsePairEntry('home-c', { ...PAIR, crop: '#demo', pad: 4 })
    expect(pair.crop).toEqual({ live: '#demo' })
    expect(pair.pad).toEqual({ top: 4, right: 4, bottom: 4, left: 4 })
  })
  test('a pair without crop gains no key', () => {
    const pair = parsePairEntry('home-a', PAIR)
    expect('crop' in pair).toBe(false)
    expect('pad' in pair).toBe(false)
  })
  test('a crop needs a frame', () => {
    const { frame: _frame, ...frameless } = PAIR
    expect(() => parsePairEntry('x', { ...frameless, crop: '#demo' })).toThrow(/needs a `frame`/)
  })
})

const map = (crop: unknown, pad?: unknown): unknown => ({
  pairs: { 'home-c': { ...PAIR, crop, ...(pad === undefined ? {} : { pad }) } },
})

describe('the crop reaches each side', () => {
  test('live crop only: the board shoots its whole frame', () => {
    const [live] = targetsFromPairMap(map('#demo', 6), 'live')
    const [board] = targetsFromPairMap(map('#demo', 6), 'board')
    expect(live?.crop).toEqual({ selector: '#demo', pad: { top: 6, right: 6, bottom: 6, left: 6 } })
    expect(board?.crop).toBeUndefined()
  })

  test('both sides cropped, unpadded', () => {
    const raw = map({ live: '#demo', board: 'section.cta' })
    expect(targetsFromPairMap(raw, 'board')[0]?.crop).toEqual({
      selector: 'section.cta',
      pad: NO_PAD,
    })
    expect(targetsFromPairMap(raw, 'live')[0]?.crop).toEqual({ selector: '#demo', pad: NO_PAD })
  })

  test('G3 reads inside the same element on each side', () => {
    const pair = parsePairEntry('home-c', { ...PAIR, crop: { live: '#demo', board: '.cta' } })
    expect(cropOf(pair, 'console')).toEqual({ crop: { selector: '#demo', pad: NO_PAD } })
    expect(cropOf(pair, 'board')).toEqual({ crop: { selector: '.cta', pad: NO_PAD } })
    expect(cropOf(parsePairEntry('home-a', PAIR), 'console')).toEqual({})
  })

  test('capture.json records the crop only when one was applied', () => {
    expect(manifestExtras({}, [], undefined)).toEqual({})
    const crop = {
      selector: '#demo',
      pad: NO_PAD,
      box: { x: 40, y: 1548, width: 1198, height: 597 },
    }
    expect(manifestExtras({}, [], undefined, crop)).toEqual({ crop })
  })
})
