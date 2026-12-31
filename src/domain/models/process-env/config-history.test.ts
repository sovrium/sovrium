/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CONFIG_HISTORY_LIMIT_WARNING, resolveHistoryLimit } from './config-history'

const limitOf = (value: string | undefined) =>
  resolveHistoryLimit({ SOVRIUM_CONFIG_HISTORY_LIMIT: value })

describe('resolveHistoryLimit', () => {
  test('unset keeps twenty, silently', () => {
    expect(resolveHistoryLimit({})).toEqual({ limit: 20 })
  })

  test('a blank value keeps twenty, silently', () => {
    expect(limitOf('')).toEqual({ limit: 20 })
    expect(limitOf('   ')).toEqual({ limit: 20 })
  })

  test('zero records nothing', () => {
    expect(limitOf('0')).toEqual({ limit: 0 })
  })

  test('the upper bound is accepted', () => {
    expect(limitOf('500')).toEqual({ limit: 500 })
    expect(limitOf('2')).toEqual({ limit: 2 })
  })

  test('digits with leading zeros are read as a number', () => {
    expect(limitOf('007')).toEqual({ limit: 7 })
  })

  test.each([
    '501',
    '-1',
    '2.5',
    'abc',
    '20 versions',
    'Infinity',
    '0x10',
    '1e2',
    '+3',
    '500.0',
    ' 5',
    '-0',
    '1000',
  ])('%p keeps twenty and warns', (value) => {
    expect(limitOf(value)).toEqual({ limit: 20, warning: CONFIG_HISTORY_LIMIT_WARNING })
  })

  test('the warning is the sentence the manual quotes', () => {
    expect(CONFIG_HISTORY_LIMIT_WARNING).toBe(
      'SOVRIUM_CONFIG_HISTORY_LIMIT must be a whole number from 0 to 500; keeping the default of 20.'
    )
  })
})
