/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseDevelopmentSeams,
  parseSovriumDevRetryDelay,
  readSovriumDevRetryDelay,
  SOVRIUM_DEV_RETRY_DELAY_VAR,
} from './dev-retry-delay'

const VAR = SOVRIUM_DEV_RETRY_DELAY_VAR

describe('parseSovriumDevRetryDelay', () => {
  test('is jitter when the variable is absent, empty or whitespace', () => {
    expect(parseSovriumDevRetryDelay({})).toBe('jitter')
    expect(parseSovriumDevRetryDelay({ [VAR]: '' })).toBe('jitter')
    expect(parseSovriumDevRetryDelay({ [VAR]: '   ' })).toBe('jitter')
  })

  test('reads max, trimmed', () => {
    expect(parseSovriumDevRetryDelay({ [VAR]: 'max' })).toBe('max')
    expect(parseSovriumDevRetryDelay({ [VAR]: ' max ' })).toBe('max')
  })

  test('refuses any other value, naming the variable and the value', () => {
    expect(() => parseSovriumDevRetryDelay({ [VAR]: 'sometimes' })).toThrow(
      /SOVRIUM_DEV_RETRY_DELAY.*"sometimes"/
    )
    expect(() => parseSovriumDevRetryDelay({ [VAR]: 'MAX' })).toThrow(/"MAX"/)
  })

  test('refuses under NODE_ENV=production, naming the variable', () => {
    expect(() => parseSovriumDevRetryDelay({ [VAR]: 'max', NODE_ENV: 'production' })).toThrow(
      /SOVRIUM_DEV_RETRY_DELAY.*NODE_ENV=production/
    )
  })

  test('refuses on a public origin, naming the variable', () => {
    expect(() =>
      parseSovriumDevRetryDelay({ [VAR]: 'max', BASE_URL: 'https://shop.example.com' })
    ).toThrow(/SOVRIUM_DEV_RETRY_DELAY.*public origin/)
  })

  test('refuses with a declared reverse proxy, naming both variables', () => {
    expect(() => parseSovriumDevRetryDelay({ [VAR]: 'max', TRUSTED_PROXY_HOPS: '1' })).toThrow(
      /SOVRIUM_DEV_RETRY_DELAY.*TRUSTED_PROXY_HOPS/
    )
  })

  test('a deployment refusal wins over an unknown value', () => {
    expect(() =>
      parseSovriumDevRetryDelay({ [VAR]: 'sometimes', BASE_URL: 'https://shop.example.com' })
    ).toThrow(/public origin/)
  })

  test('accepts max on a loopback origin', () => {
    expect(parseSovriumDevRetryDelay({ [VAR]: 'max', BASE_URL: 'http://localhost:3000' })).toBe(
      'max'
    )
  })
})

describe('readSovriumDevRetryDelay', () => {
  test('is max only where the boot would accept it', () => {
    expect(readSovriumDevRetryDelay({ [VAR]: 'max' })).toBe('max')
    expect(readSovriumDevRetryDelay({})).toBe('jitter')
    expect(readSovriumDevRetryDelay({ [VAR]: 'sometimes' })).toBe('jitter')
    expect(readSovriumDevRetryDelay({ [VAR]: 'max', NODE_ENV: 'production' })).toBe('jitter')
    expect(readSovriumDevRetryDelay({ [VAR]: 'max', BASE_URL: 'https://shop.example.com' })).toBe(
      'jitter'
    )
    expect(readSovriumDevRetryDelay({ [VAR]: 'max', TRUSTED_PROXY_HOPS: '2' })).toBe('jitter')
  })
})

describe('parseDevelopmentSeams', () => {
  test('refuses either seam, the clock first', () => {
    expect(() => parseDevelopmentSeams({ SOVRIUM_DEV_CLOCK: 'next week', [VAR]: 'often' })).toThrow(
      /SOVRIUM_DEV_CLOCK/
    )
    expect(() => parseDevelopmentSeams({ [VAR]: 'often' })).toThrow(/SOVRIUM_DEV_RETRY_DELAY/)
    expect(() =>
      parseDevelopmentSeams({ SOVRIUM_DEV_CLOCK: '2026-09-24', [VAR]: 'max' })
    ).not.toThrow()
  })
})
