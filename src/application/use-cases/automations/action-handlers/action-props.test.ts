/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stringProp, tableProp } from './action-props'

describe('tableProp', () => {
  test('reads a table named as text', () => {
    expect(tableProp({ table: 'tickets' })).toBe('tickets')
  })

  test('reads anything but text as no table, where a string reading would coerce it', () => {
    for (const table of [['tickets'], 7, { name: 'tickets' }, true, null, undefined]) {
      expect(tableProp({ table })).toBe('')
    }
    expect(stringProp({ table: ['tickets'] }, 'table')).toBe('tickets')
  })
})
