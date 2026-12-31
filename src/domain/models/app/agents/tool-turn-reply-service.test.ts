/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toolTurnReply } from './tool-turn-reply-service'

describe('toolTurnReply', () => {
  test("the model's own answer wins", () => {
    expect(toolTurnReply('Three rows.', [{ outcome: 'denied' }])).toBe('Three rows.')
  })

  test('a turn ending on a refused call says it was refused', () => {
    expect(toolTurnReply('', [{ outcome: 'ok' }, { outcome: 'denied' }])).toContain(
      'do not have permission'
    )
  })

  test('a turn whose lookups ran without a summary says so', () => {
    expect(toolTurnReply('', [{ outcome: 'ok' }])).toContain('did not return a final summary')
  })
})
