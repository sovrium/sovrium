/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { parseEcoMode, DEFAULT_ECO_MODE } from './eco-mode'

describe('parseEcoMode', () => {
  test('defaults to balanced when unset', () => {
    expect(parseEcoMode({})).toBe(DEFAULT_ECO_MODE)
    expect(parseEcoMode({ ECO_MODE: undefined })).toBe('balanced')
  })

  test('parses strict / balanced / lenient canonical values', () => {
    expect(parseEcoMode({ ECO_MODE: 'strict' })).toBe('strict')
    expect(parseEcoMode({ ECO_MODE: 'balanced' })).toBe('balanced')
    expect(parseEcoMode({ ECO_MODE: 'lenient' })).toBe('lenient')
  })

  // The retired `off` / `on` / `auto` aliases are REJECTED rather than
  // resolved silently (to `balanced` or `lenient`), so an operator who kept an
  // old spelling learns it is retired instead of quietly running a posture
  // nobody chose.
  test('rejects the retired off / on / auto aliases instead of resolving them', () => {
    for (const retired of ['off', 'on', 'auto']) {
      expect(() => parseEcoMode({ ECO_MODE: retired })).toThrow(/ECO_MODE/)
    }
    // Control: the canonical spelling of the posture `off` named still works.
    expect(parseEcoMode({ ECO_MODE: 'lenient' })).toBe('lenient')
  })

  // `strcit` must not resolve to `balanced` — indistinguishable from never
  // setting the variable — or an operator who believes they opted into the
  // strictest posture runs the middle one, and the dashboard agrees.
  test('throws on a set-but-unrecognised value, naming the var and the vocabulary', () => {
    expect(() => parseEcoMode({ ECO_MODE: 'garbage' })).toThrow(
      /Invalid ECO_MODE: expected "strict", "balanced" or "lenient", got "garbage"/
    )
    expect(() => parseEcoMode({ ECO_MODE: 'strcit' })).toThrow(/ECO_MODE/)
  })

  test('an unset or empty value keeps the default — only a SET value can be wrong', () => {
    expect(parseEcoMode({})).toBe('balanced')
    expect(parseEcoMode({ ECO_MODE: '' })).toBe('balanced')
    expect(parseEcoMode({ ECO_MODE: '   ' })).toBe('balanced')
    expect(parseEcoMode({ ECO_MODE: undefined })).toBe('balanced')
  })
})

// `ECO_MODE`'s effect is observable through `resolveEffectiveLowDataDefault`
// — covered in `eco-low-data-default.test.ts` — rather than through a list of
// sub-knobs a posture claims to "activate", which would be unfalsifiable.
