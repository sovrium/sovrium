/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { tablesOfConfig, takesFromVersion } from './last-taken-service'

const CLIENT = { id: 1, name: 'client' }
const NOTE = { id: 2, name: 'note' }

const app = (fields: ReadonlyArray<Record<string, unknown>>, ...more: readonly unknown[]) => ({
  tables: [{ id: 1, name: 'bookings', fields }, ...more],
})

describe('tablesOfConfig()', () => {
  it('answers the tables of a config, and none of what is not one', () => {
    expect(tablesOfConfig({ tables: [{ name: 'bookings' }, null, 'junk'] })).toEqual([
      { name: 'bookings' },
    ])
    expect(tablesOfConfig(undefined)).toEqual([])
    expect(tablesOfConfig({ tables: 'junk' })).toEqual([])
  })
})

describe('takesFromVersion()', () => {
  const version = app([CLIENT, NOTE], { id: 2, name: 'quotes', fields: [CLIENT] })
  const current = app([CLIENT])

  it('is true for the number or the name of a detail that left', () => {
    expect(takesFromVersion(version, current, app([CLIENT, { id: 2, name: 'remark' }]))).toBe(true)
    expect(takesFromVersion(version, current, app([CLIENT, { id: 9, name: 'note' }]))).toBe(true)
    expect(takesFromVersion(version, current, app([CLIENT, { id: 9, name: 'remark' }]))).toBe(false)
  })

  it('is true for the number or the name of a kind of thing that left', () => {
    const visits = { name: 'visits', fields: [CLIENT] }
    expect(takesFromVersion(version, current, app([CLIENT], { ...visits, id: 2 }))).toBe(true)
    expect(takesFromVersion(version, current, app([CLIENT], { id: 9, name: 'quotes' }))).toBe(true)
    expect(takesFromVersion(version, current, app([CLIENT], { ...visits, id: 9 }))).toBe(false)
  })

  it('is false for what the app still has, renamed or numbered again', () => {
    const quotes = { id: 2, name: 'quotes', fields: [CLIENT] }
    const now = app([CLIENT, { id: 2, name: 'remark' }], quotes)
    expect(takesFromVersion(version, now, app([CLIENT, { id: 2, name: 'word' }], quotes))).toBe(
      false
    )
    expect(takesFromVersion(version, now, now)).toBe(false)
    expect(takesFromVersion(version, now, app([CLIENT]))).toBe(false)
    expect(takesFromVersion({}, now, now)).toBe(false)
  })
})
