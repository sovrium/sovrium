/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseSovriumSelfSeed, selfSeedGateAllows } from './self-seed'

describe('parseSovriumSelfSeed', () => {
  test('unset, empty or whitespace is off', () => {
    expect(parseSovriumSelfSeed({})).toBe('off')
    expect(parseSovriumSelfSeed({ SOVRIUM_SELF_SEED: '' })).toBe('off')
    expect(parseSovriumSelfSeed({ SOVRIUM_SELF_SEED: '   ' })).toBe('off')
  })

  test('the exact word reset unlocks every mode', () => {
    expect(parseSovriumSelfSeed({ SOVRIUM_SELF_SEED: 'reset' })).toBe('reset')
    expect(parseSovriumSelfSeed({ SOVRIUM_SELF_SEED: ' reset ' })).toBe('reset')
  })

  test('any other value allows the additive modes only', () => {
    for (const value of ['upsert', 'if-empty', '1', 'true', 'RESET', 'replace']) {
      expect(parseSovriumSelfSeed({ SOVRIUM_SELF_SEED: value })).toBe('additive')
    }
  })
})

describe('selfSeedGateAllows', () => {
  test('off allows nothing', () => {
    for (const mode of ['if-empty', 'upsert', 'replace', 'reset']) {
      expect(selfSeedGateAllows('off', mode)).toBe(false)
    }
  })

  test('additive allows if-empty and upsert, never replace or reset', () => {
    expect(selfSeedGateAllows('additive', 'if-empty')).toBe(true)
    expect(selfSeedGateAllows('additive', 'upsert')).toBe(true)
    expect(selfSeedGateAllows('additive', 'replace')).toBe(false)
    expect(selfSeedGateAllows('additive', 'reset')).toBe(false)
  })

  test('reset allows every mode', () => {
    for (const mode of ['if-empty', 'upsert', 'replace', 'reset']) {
      expect(selfSeedGateAllows('reset', mode)).toBe(true)
    }
  })
})
