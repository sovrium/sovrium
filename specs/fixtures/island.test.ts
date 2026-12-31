/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { describePendingIslands, type PendingIsland } from './island'

describe('describePendingIslands', () => {
  test('is undefined when no island is pending', () => {
    expect(describePendingIslands([])).toBeUndefined()
  })

  test('names each pending island with its state and whether it was on screen', () => {
    const list: readonly PendingIsland[] = [
      { name: 'data-table', state: 'not-mounted', inViewport: false },
      { name: 'ai-chat', state: 'mounted-not-ready', inViewport: true },
    ]

    expect(describePendingIslands(list)).toBe(
      'data-table: not-mounted, outside viewport; ai-chat: mounted-not-ready, in viewport'
    )
  })

  test('labels a host with an empty data-island value', () => {
    expect(describePendingIslands([{ name: '', state: 'not-mounted', inViewport: true }])).toBe(
      '(unnamed): not-mounted, in viewport'
    )
  })
})
