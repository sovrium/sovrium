/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_OFFICE_CONCURRENCY, DEFAULT_OFFICE_TIMEOUT_MS, parseOfficeEnv } from './office'

describe('parseOfficeEnv', () => {
  test('unset, office conversion is off with the default timeout', () => {
    expect(parseOfficeEnv({})).toEqual({
      ok: true,
      config: {
        provider: undefined,
        timeoutMs: DEFAULT_OFFICE_TIMEOUT_MS,
        concurrency: DEFAULT_OFFICE_CONCURRENCY,
      },
    })
  })

  test('reads a Gotenberg engine and its timeout', () => {
    expect(
      parseOfficeEnv({
        OFFICE_PROVIDER: 'gotenberg',
        OFFICE_URL: 'http://office:3000/',
        OFFICE_TIMEOUT_MS: '1000',
      })
    ).toEqual({
      ok: true,
      config: {
        provider: 'gotenberg',
        url: 'http://office:3000',
        timeoutMs: 1000,
        concurrency: DEFAULT_OFFICE_CONCURRENCY,
      },
    })
  })

  test('refuses an unknown provider or a timeout that is not a positive integer', () => {
    expect(parseOfficeEnv({ OFFICE_PROVIDER: 'word' }).ok).toBe(false)
    expect(parseOfficeEnv({ OFFICE_TIMEOUT_MS: '-5' }).ok).toBe(false)
  })

  test('reads OFFICE_CONCURRENCY, and refuses one that is not a positive integer', () => {
    const parsed = parseOfficeEnv({ OFFICE_CONCURRENCY: '4' })
    expect(parsed.ok && parsed.config.concurrency).toBe(4)
    expect(parseOfficeEnv({ OFFICE_CONCURRENCY: '0' }).ok).toBe(false)
    expect(parseOfficeEnv({ OFFICE_CONCURRENCY: '1.5' }).ok).toBe(false)
  })
})
