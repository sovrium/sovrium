/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { actionIconsOf } from './action-icons'

describe('actionIconsOf', () => {
  test('resolves each named icon of bulk, row and column actions once, by name', () => {
    const icons = actionIconsOf({
      bulkActions: [{ label: 'Send', icon: 'mail' }],
      rowActions: [{ label: 'Open', icon: 'mail' }],
      columns: [{ field: 'a' }, { actions: [{ label: 'Archive', icon: 'archive' }] }],
    })
    expect(Object.keys(icons ?? {}).sort()).toEqual(['archive', 'mail'])
    expect(Array.isArray(icons?.['mail'])).toBe(true)
  })

  test('leaves out a name Lucide does not have, and answers undefined with no icon', () => {
    expect(actionIconsOf({ bulkActions: [{ label: 'X', icon: 'no-such-icon-anywhere' }] })).toBe(
      undefined
    )
    expect(actionIconsOf({ bulkActions: [{ label: 'X' }] })).toBe(undefined)
  })
})
