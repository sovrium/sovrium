/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withRawIslandUiStrings } from './raw-island-ui-strings'

const viewer = {
  'data-island': 'admin-agent-conversations',
  'data-island-props': '{"agentNames":["support"]}',
}

describe('withRawIslandUiStrings', () => {
  test('a French page hands the conversation viewer its words', () => {
    const props = withRawIslandUiStrings(viewer, 'fr', undefined)
    const parsed = JSON.parse(String(props?.['data-island-props'])) as {
      readonly agentNames: readonly string[]
      readonly uiStrings: Readonly<Record<string, string>>
    }
    expect(parsed.agentNames).toEqual(['support'])
    expect(parsed.uiStrings['agentConversations.retry']).toBe('Réessayer')
  })

  test('an English page leaves the props byte-identical', () => {
    expect(withRawIslandUiStrings(viewer, 'en', undefined)).toBe(viewer)
  })

  test('another island, or unreadable props, come back as they are', () => {
    const other = { 'data-island': 'search', 'data-island-props': '{}' }
    expect(withRawIslandUiStrings(other, 'fr', undefined)).toBe(other)
    const broken = { ...viewer, 'data-island-props': '{not json' }
    expect(withRawIslandUiStrings(broken, 'fr', undefined)).toBe(broken)
  })
})
