/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { convertMomentDateFormat } from './date-format-conversion-service'

describe('convertMomentDateFormat', () => {
  test('rewrites the tokens with an exact equivalent', () => {
    expect(convertMomentDateFormat('YYYY-MM-DD')).toBe('yyyy-MM-dd')
    expect(convertMomentDateFormat('DD/MM/YYYY HH:mm:ss')).toBe('dd/MM/yyyy HH:mm:ss')
    expect(convertMomentDateFormat('dddd D MMMM')).toBe('EEEE d MMMM')
    expect(convertMomentDateFormat('ddd, MMM D')).toBe('EEE, MMM d')
  })

  test('turns a bracketed literal into a quoted one', () => {
    expect(convertMomentDateFormat('YYYY [at] HH:mm')).toBe("yyyy 'at' HH:mm")
  })

  test('refuses a pattern holding a token with no equivalent', () => {
    expect(convertMomentDateFormat('hh:mm A')).toBeUndefined()
    expect(convertMomentDateFormat('Do MMMM')).toBeUndefined()
    expect(convertMomentDateFormat('YY')).toBeUndefined()
    expect(convertMomentDateFormat("YYYY 'x'")).toBeUndefined()
    expect(convertMomentDateFormat('[unclosed')).toBeUndefined()
  })
})
