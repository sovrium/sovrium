/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isEmbeddedAgent } from './agent-embed'

describe('isEmbeddedAgent', () => {
  test('only an embed object whose enabled is exactly true is turned on', () => {
    expect(isEmbeddedAgent({ embed: { enabled: true } })).toBe(true)
    expect(isEmbeddedAgent({ embed: { enabled: true, origins: ['https://a.example'] } })).toBe(true)
  })

  test('no embed, an embed turned off, or an enabled that is not true, is not embedded', () => {
    const shapes: readonly unknown[] = [
      undefined,
      null,
      {},
      { enabled: false },
      { enabled: 'true' },
      { origins: [] },
      'true',
    ]
    shapes.forEach((embed) => {
      expect(isEmbeddedAgent({ embed }), JSON.stringify(embed) ?? 'undefined').toBe(false)
    })
    expect(isEmbeddedAgent({})).toBe(false)
  })
})
