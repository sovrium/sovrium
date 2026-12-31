/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readBearerToken } from './bearer-token'

describe('readBearerToken', () => {
  test('reads the token after the scheme, in any case, over spaces or tabs', () => {
    expect(readBearerToken('Bearer abc')).toBe('abc')
    expect(readBearerToken('bearer abc')).toBe('abc')
    expect(readBearerToken('BEARER \t abc')).toBe('abc')
    expect(readBearerToken('Bearer abc  ')).toBe('abc')
  })

  test('anything else is no token', () => {
    for (const header of [
      undefined,
      '',
      'Bearer',
      'Bearer ',
      'abc',
      'Basic abc',
      'Bearer abc def',
      ' Bearer abc',
      'Bearerabc',
    ]) {
      expect(readBearerToken(header)).toBeUndefined()
    }
  })
})
