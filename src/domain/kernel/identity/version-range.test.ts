/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseVersionRange, rangeCoversVersion } from './version-range'

describe('parseVersionRange', () => {
  test('reads the comparators GitHub writes, joined by commas', () => {
    expect(parseVersionRange('>= 0.23.0, <= 0.48.2')).toEqual([
      { operator: '>=', version: '0.23.0' },
      { operator: '<=', version: '0.48.2' },
    ])
    expect(parseVersionRange('< 0.47.1')).toEqual([{ operator: '<', version: '0.47.1' }])
    expect(parseVersionRange('>=1.0.0')).toEqual([{ operator: '>=', version: '1.0.0' }])
  })

  test('a bare version is an exact match, and a tag spelling is accepted', () => {
    expect(parseVersionRange('v0.12.0')).toEqual([{ operator: '=', version: '0.12.0' }])
  })

  test('an empty range or an unknown part is no range', () => {
    expect(parseVersionRange('')).toBeUndefined()
    expect(parseVersionRange('>= 0.23.0, ~> 1.0')).toBeUndefined()
    expect(parseVersionRange('>= 0.23.0 || < 0.1.0')).toBeUndefined()
  })
})

describe('rangeCoversVersion', () => {
  test('every comparator must hold, compared numerically', () => {
    expect(rangeCoversVersion('>= 0.23.0, <= 0.48.2', '0.48.2')).toBe(true)
    expect(rangeCoversVersion('>= 0.23.0, <= 0.48.2', '0.23.0')).toBe(true)
    expect(rangeCoversVersion('>= 0.23.0, <= 0.48.2', '0.49.0')).toBe(false)
    expect(rangeCoversVersion('>= 0.23.0, <= 0.48.2', '0.22.4')).toBe(false)
    expect(rangeCoversVersion('<= 0.47.1', '0.10.0')).toBe(true)
    expect(rangeCoversVersion('< 0.47.1', '0.47.1')).toBe(false)
    expect(rangeCoversVersion('> 0.9.0', '0.10.0')).toBe(true)
    expect(rangeCoversVersion('= 0.12.0', '0.12.0')).toBe(true)
  })

  test('build metadata is ignored, and a pre-release sorts before its release', () => {
    expect(rangeCoversVersion('<= 0.48.2', '0.48.2-dev+1a2b3c4')).toBe(true)
    expect(rangeCoversVersion('>= 0.49.0', '0.49.0-dev+1a2b3c4')).toBe(false)
  })

  test('an open-ended range with no fix covers every later version', () => {
    expect(rangeCoversVersion('>= 0.23.0', '999.0.0')).toBe(true)
  })

  test('a range nobody can read is no proof of safety: it covers', () => {
    expect(rangeCoversVersion('~> 1.0', '0.48.2')).toBe(true)
    expect(rangeCoversVersion('<= 0.47.1', 'not a version')).toBe(true)
  })
})
