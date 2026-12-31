/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isAuthoredEmpty, stampAsWritten } from './authored-empty-text'

describe('stampAsWritten', () => {
  test('stamps a text written with empty content, at any depth', () => {
    const page = {
      components: [{ type: 'container', children: [{ type: 'text', content: '' }] }],
    }
    const stamped = stampAsWritten(page)
    const text = stamped.components[0]?.children[0] as Record<string, unknown>
    expect(isAuthoredEmpty(text)).toBe(true)
  })

  test('leaves a text holding a reference unstamped, even one that will resolve to nothing', () => {
    const text = { type: 'text', content: '$app.version' }
    expect(isAuthoredEmpty(stampAsWritten(text))).toBe(false)
  })

  test('stamps only texts, never another node with empty content', () => {
    const badge = { type: 'badge', content: '' }
    expect(stampAsWritten(badge)).toBe(badge)
  })

  test('returns a tree holding no empty text by reference', () => {
    const page = { components: [{ type: 'text', content: 'Hello' }] }
    expect(stampAsWritten(page)).toBe(page)
  })

  test('keeps a symbol stamp an earlier pass set on a rebuilt node', () => {
    const mark = Symbol('mark')
    const page = { [mark]: 1, components: [{ type: 'text', content: '' }] }
    expect(stampAsWritten(page)[mark]).toBe(1)
  })
})
