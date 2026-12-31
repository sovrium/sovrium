/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { publisherWire } from './shared-filter-wire-service'

describe('publisherWire', () => {
  test('a param publisher writes its param, mirrored only when asked', () => {
    expect(publisherWire({ bindTo: 'deals', param: 'q' })).toEqual({
      bindTo: 'deals',
      keys: [{ bagKey: 'q' }],
    })
    expect(publisherWire({ bindTo: 'deals', param: 'q', url: true })?.keys).toEqual([
      { bagKey: 'q', urlKey: 'deals.q' },
    ])
  })

  test('a condition publisher writes one condition key, mirrored under its field', () => {
    expect(publisherWire({ bindTo: 'deals', field: 'stage', operator: 'eq', url: true })).toEqual({
      bindTo: 'deals',
      keys: [{ bagKey: '@eq:stage', urlKey: 'deals.stage' }],
      onValue: 'true',
    })
    expect(
      publisherWire({ bindTo: 'deals', field: 'stage', operator: 'eq', value: 'lead' })?.onValue
    ).toBe('lead')
  })

  test('a period writes two keys: two conditions, or two params', () => {
    expect(publisherWire({ bindTo: 'deals', field: 'closing' })?.keys).toEqual([
      { bagKey: '@gte:closing' },
      { bagKey: '@lte:closing' },
    ])
    expect(publisherWire({ bindTo: 'p', params: { from: 'from', to: 'to' } })?.keys).toEqual([
      { bagKey: 'from' },
      { bagKey: 'to' },
    ])
  })

  test('nothing for a declaration naming no channel', () => {
    expect(publisherWire(undefined)).toBeUndefined()
    expect(publisherWire({ param: 'q' })).toBeUndefined()
  })
})
