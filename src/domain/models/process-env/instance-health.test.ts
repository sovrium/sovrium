/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_INSTANCE_HEALTH_TIMEOUT_MS,
  parseSovriumInstanceHealthTimeoutMs,
  resolveInstanceHealthTimeoutMs,
  SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS_VAR,
} from './instance-health'

const env = (value: string | undefined) => ({ [SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS_VAR]: value })

describe('SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS', () => {
  test('unset or blank is ten seconds', () => {
    expect(parseSovriumInstanceHealthTimeoutMs(env(undefined))).toBe(10_000)
    expect(parseSovriumInstanceHealthTimeoutMs(env(' '))).toBe(DEFAULT_INSTANCE_HEALTH_TIMEOUT_MS)
  })

  test('the range ends are accepted', () => {
    expect(parseSovriumInstanceHealthTimeoutMs(env('100'))).toBe(100)
    expect(parseSovriumInstanceHealthTimeoutMs(env('60000'))).toBe(60_000)
  })

  test.each([['50'], ['99'], ['60001'], ['120000'], ['ten seconds'], ['1.5e3'], ['-200']])(
    '%s refuses the boot naming the variable',
    (value) => {
      expect(() => parseSovriumInstanceHealthTimeoutMs(env(value))).toThrow(
        SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS_VAR
      )
    }
  )

  test('a probe under way reads the default when the value is malformed', () => {
    expect(resolveInstanceHealthTimeoutMs(env('50'))).toBe(DEFAULT_INSTANCE_HEALTH_TIMEOUT_MS)
    expect(resolveInstanceHealthTimeoutMs(env('1500'))).toBe(1500)
  })
})
