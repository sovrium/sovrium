/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RENAMED_COMPONENT_TYPES } from './renamed-types'

describe('RENAMED_COMPONENT_TYPES', () => {
  test('five renames, each message naming the old and the new name in backticks', () => {
    expect(RENAMED_COMPONENT_TYPES).toHaveLength(5)
    for (const [name, { replacement, message }] of RENAMED_COMPONENT_TYPES) {
      expect(message).toStartWith(`\`${name}\` is now \`${replacement}\``)
      expect(message).toContain(`rename the \`type\` to \`${replacement}\``)
    }
  })

  test('drawer and calendar are not refused: both carry their shadcn meaning', () => {
    const names = new Set(RENAMED_COMPONENT_TYPES.map(([name]) => name))
    expect(names.has('drawer')).toBe(false)
    expect(names.has('calendar')).toBe(false)
  })
})
