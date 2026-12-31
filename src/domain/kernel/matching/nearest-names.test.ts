/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { nearestNames } from './nearest-names'

const SERVED = ['config_read', 'config_validate', 'config_schema', 'config_status'].map(
  (suffix) => ({ name: `field-notes_${suffix}`, suffix })
)

describe('nearestNames', () => {
  test('a name under another prefix finds the tool with its own part first', () => {
    expect(nearestNames('studio_config_read', SERVED, 5)[0]).toBe('field-notes_config_read')
  })

  test('a misspelt name finds the nearest one first', () => {
    expect(nearestNames('field-notes_config_raed', SERVED, 5)[0]).toBe('field-notes_config_read')
  })

  test('at most max names, every one a candidate', () => {
    const names = nearestNames('anything', SERVED, 2)
    expect(names).toHaveLength(2)
    names.forEach((name) => expect(SERVED.map((tool) => tool.name)).toContain(name))
  })
})
