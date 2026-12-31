/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CssLengthSchema } from './css-length'

describe('CssLengthSchema', () => {
  const decode = Schema.decodeUnknownSync(CssLengthSchema)

  test('accepts px and rem lengths', () => {
    expect(['6rem', '340px', '7.5rem', '.5rem'].map((value) => decode(value))).toEqual([
      '6rem',
      '340px',
      '7.5rem',
      '.5rem',
    ])
  })

  test('refuses other units, a bare number and a negative length', () => {
    expect(() => decode('25%')).toThrow(/px` or `rem/)
    expect(() => decode('10vh')).toThrow()
    expect(() => decode('90')).toThrow()
    expect(() => decode('-4px')).toThrow()
  })
})
