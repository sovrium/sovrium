/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { controlOverlay } from './resolve-record-drawer-controls'

const english = { currentLang: 'en-GB' } as unknown as Parameters<typeof controlOverlay>[1]
const columnOf = (column: Record<string, unknown>) =>
  column as unknown as Parameters<typeof controlOverlay>[0]

describe('controlOverlay — a link', () => {
  const crews = { type: 'relationship', relatedTable: 'crews' }
  const severalOf = (column: Record<string, unknown>) =>
    controlOverlay(columnOf({ ...crews, ...column }), english).allowMultiple

  test('holds several records when it is many-to-many, unless its column takes one', () => {
    expect(severalOf({ relationType: 'many-to-many' })).toBe(true)
    expect(severalOf({ relationType: 'many-to-many', allowMultiple: false })).toBeUndefined()
  })

  test('holds one otherwise, unless its column takes several', () => {
    expect(severalOf({ relationType: 'many-to-one' })).toBeUndefined()
    expect(severalOf({ relationType: 'many-to-one', allowMultiple: true })).toBe(true)
  })
})

describe('controlOverlay — a default the server fills', () => {
  test('a datetime defaulting to $now starts empty and is filled by the server', () => {
    const overlay = controlOverlay(columnOf({ type: 'datetime', default: '$now' }), english)
    expect(overlay.defaultValue).toBeUndefined()
    expect(overlay.serverFills).toBe(true)
  })

  test('a date written as an ISO day starts on that day', () => {
    const overlay = controlOverlay(columnOf({ type: 'date', default: '2027-01-15' }), english)
    expect(overlay.defaultValue).toBe('2027-01-15')
    expect(overlay.serverFills).toBeUndefined()
  })
})
