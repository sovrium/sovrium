/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { configChildren, resolveConfigPath, summariseConfigValue } from './config-tree-index'

const CONFIG = {
  name: 'crews',
  tables: [
    { id: 1, name: 'crew_north_early', fields: [{ id: 1, name: 'lead' }] },
    { id: 2, name: 'crew_south_day', fields: [] },
  ],
}

describe('resolveConfigPath', () => {
  test('a blank path names the whole config', () => {
    expect(resolveConfigPath(CONFIG, undefined)).toEqual({ found: true, value: CONFIG })
  })

  test('a list entry is addressed by its name, then by its id or position', () => {
    expect(resolveConfigPath(CONFIG, 'tables.crew_south_day')).toEqual({
      found: true,
      value: CONFIG.tables[1],
    })
    expect(resolveConfigPath(CONFIG, 'tables.crew_north_early.fields.lead')).toMatchObject({
      found: true,
      value: { name: 'lead' },
    })
    expect(resolveConfigPath(CONFIG, 'tables.1')).toMatchObject({ found: true })
  })

  test('an unknown segment names what resolves where the walk stopped', () => {
    expect(resolveConfigPath(CONFIG, 'tables.crew_west')).toEqual({
      found: false,
      segment: 'crew_west',
      resolved: 'tables',
      available: ['crew_north_early', 'crew_south_day'],
    })
  })
})

describe('configChildren', () => {
  test('names each child and says what it holds', () => {
    expect(configChildren(CONFIG)).toEqual([
      { segment: 'name', description: '"crews"' },
      { segment: 'tables', description: 'list of 2' },
    ])
    expect(configChildren(CONFIG.tables).map((child) => child.segment)).toEqual([
      'crew_north_early',
      'crew_south_day',
    ])
  })

  test('a long value is cut', () => {
    expect([...summariseConfigValue('x'.repeat(200))].length).toBeLessThanOrEqual(60)
  })
})
