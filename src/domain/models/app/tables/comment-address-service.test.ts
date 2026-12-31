/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { belongsToAddress, commentTableKeysOf } from './comment-address-service'

describe('belongsToAddress', () => {
  const address = { recordId: '1', tableKeys: ['7', 'incidents'] }

  test('accepts a comment on the addressed record, under either table spelling', () => {
    expect(belongsToAddress({ recordId: '1', tableId: '7' }, address)).toBe(true)
    expect(belongsToAddress({ recordId: '1', tableId: 'incidents' }, address)).toBe(true)
  })

  test('refuses a comment written on another record of the same table', () => {
    expect(belongsToAddress({ recordId: '2', tableId: '7' }, address)).toBe(false)
  })

  test('refuses a comment on the same record id of another table', () => {
    expect(belongsToAddress({ recordId: '1', tableId: '8' }, address)).toBe(false)
  })
})

describe('commentTableKeysOf', () => {
  test('names the table by its id and its name', () => {
    expect(commentTableKeysOf({ id: 7, name: 'incidents' })).toEqual(['7', 'incidents'])
  })

  test('names a table that declares no id by its name alone', () => {
    expect(commentTableKeysOf({ name: 'incidents' })).toEqual(['incidents'])
  })

  test('keeps the URL segment once, whichever spelling it is', () => {
    expect(commentTableKeysOf({ id: 7, name: 'incidents' }, '7')).toEqual(['7', 'incidents'])
    expect(commentTableKeysOf({ id: 7, name: 'incidents' }, 'incidents')).toEqual([
      'incidents',
      '7',
    ])
  })
})
