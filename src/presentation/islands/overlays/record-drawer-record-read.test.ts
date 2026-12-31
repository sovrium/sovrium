/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keepTyped } from './record-drawer-record-read'

describe('the record read again under an open sheet', () => {
  test('what the person typed stays; every other control follows the record', () => {
    const before = { title: 'Oak', seats: '6', note: '' }
    const held = { title: 'Oak room', seats: '6', note: '' }
    const next = { title: 'Oak', seats: '8', note: '', total: '8' }
    expect(keepTyped(held, before, next)).toEqual({
      title: 'Oak room',
      seats: '8',
      note: '',
      total: '8',
    })
  })

  test('a control the person filled that the record had no value for stays filled', () => {
    expect(keepTyped({ note: 'call back' }, {}, { note: '' })).toEqual({ note: 'call back' })
  })
})
