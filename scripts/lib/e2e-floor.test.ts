/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { E2E_ABSOLUTE_FLOOR, E2E_FULL_SUITE_FLOOR, floorForListed, parseShard } from './e2e-floor'

describe('floorForListed', () => {
  test('no listed count keeps the historical absolute floor', () => {
    expect(floorForListed(undefined)).toBe(E2E_FULL_SUITE_FLOOR)
    expect(floorForListed(0)).toBe(E2E_FULL_SUITE_FLOOR)
    expect(floorForListed(Number.NaN)).toBe(E2E_FULL_SUITE_FLOOR)
  })

  test('pre-fold and post-fold sweeps each get a share of their own count', () => {
    expect(floorForListed(2254)).toBe(1916)
    expect(floorForListed(1270)).toBe(1080)
  })

  test('the absolute backstop wins for a tiny listing', () => {
    expect(floorForListed(100)).toBe(E2E_ABSOLUTE_FLOOR)
  })
})

describe('floorForListed — sharded', () => {
  test('a shard is held against its own listed count, at the same ratio', () => {
    expect(floorForListed(635, 2)).toBe(540)
  })

  test('the absolute numbers are shared out between the shards', () => {
    expect(floorForListed(undefined, 2)).toBe(Math.ceil(E2E_FULL_SUITE_FLOOR / 2))
    expect(floorForListed(100, 2)).toBe(Math.ceil(E2E_ABSOLUTE_FLOOR / 2))
  })

  test('a nonsense shard count is an unsharded run', () => {
    expect(floorForListed(undefined, 0)).toBe(E2E_FULL_SUITE_FLOOR)
    expect(floorForListed(undefined, 1.5)).toBe(E2E_FULL_SUITE_FLOOR)
  })
})

describe('parseShard', () => {
  test('reads n/m', () => {
    expect(parseShard('1/2')).toEqual({ index: 1, total: 2 })
    expect(parseShard(' 2/2 ')).toEqual({ index: 2, total: 2 })
  })

  test('refuses anything else', () => {
    for (const bad of [undefined, '', '0/2', '3/2', '1-of-2', '1/0', 'a/b']) {
      expect(parseShard(bad)).toBeUndefined()
    }
  })
})
