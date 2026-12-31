/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { originEntryRefusal, parseOriginList } from './origin-list'

describe('originEntryRefusal', () => {
  test('names the variable it is checking in every refusal', () => {
    expect(originEntryRefusal('SOME_ORIGINS', '*')).toBe(
      'SOME_ORIGINS: "*" is not allowed (name each origin)'
    )
  })

  test('accepts https origins with or without a port, and localhost over http', () => {
    expect(originEntryRefusal('V', 'https://app.example.com')).toBeUndefined()
    expect(originEntryRefusal('V', 'https://app.example.com:8443')).toBeUndefined()
    expect(originEntryRefusal('V', 'http://localhost:5173')).toBeUndefined()
    expect(originEntryRefusal('V', 'http://127.0.0.1')).toBeUndefined()
  })
})

describe('parseOriginList', () => {
  test('unset is no list, blank is a refusal', () => {
    expect(parseOriginList('V', undefined, /\s+/)).toEqual({ _tag: 'Unset' })
    expect(parseOriginList('V', '   ', /\s+/)).toEqual({
      _tag: 'Refused',
      message: 'V is set but names no origin',
    })
  })

  test('normalises each entry before validating it', () => {
    expect(parseOriginList('V', 'HTTPS://A.EXAMPLE', /\s+/, (e) => e.toLowerCase())).toEqual({
      _tag: 'Origins',
      origins: ['https://a.example'],
    })
  })
})
