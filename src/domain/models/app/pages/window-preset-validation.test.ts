/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

const analyticsPage = (window: unknown, extra: Record<string, unknown> = {}) => ({
  name: 'analytics',
  path: '/analytics',
  window,
  ...extra,
})

describe('collectPageBindingViolations — window presets', () => {
  test('accepts a coherent window', () => {
    expect(
      collectPageBindingViolations(
        analyticsPage({ param: 'period', default: '7d', presets: [{ id: '24h' }, { id: '7d' }] })
      )
    ).toEqual([])
  })

  test('rejects a preset id that is not a span, naming it and the grammar', () => {
    const [violation] = collectPageBindingViolations(
      analyticsPage({ default: '7d', presets: [{ id: '7d' }, { id: 'all' }] })
    )

    expect(violation).toContain('all')
    expect(violation).toContain('h, d or w')
  })

  test('rejects a duplicated preset id', () => {
    const [violation] = collectPageBindingViolations(
      analyticsPage({ default: '7d', presets: [{ id: '7d' }, { id: '7d' }] })
    )

    expect(violation).toContain('more than once')
    expect(violation).toContain('7d')
  })

  test('rejects a default naming no declared preset, listing the ids', () => {
    const [violation] = collectPageBindingViolations(
      analyticsPage({ default: '90d', presets: [{ id: '24h' }, { id: '7d' }] })
    )

    expect(violation).toContain('90d')
    expect(violation).toContain('24h, 7d')
  })

  test('rejects a window param shadowing a declared query property', () => {
    const [violation] = collectPageBindingViolations(
      analyticsPage(
        { param: 'period', default: '7d', presets: [{ id: '7d' }] },
        { query: { period: { default: 'a', enum: ['a'] } } }
      )
    )

    expect(violation).toContain('"period"')
    expect(violation).toContain('two independent allow-lists')
  })

  test('catches the collision on the DEFAULT param name too', () => {
    const [violation] = collectPageBindingViolations(
      analyticsPage(
        { default: '7d', presets: [{ id: '7d' }] },
        { query: { period: { default: 'a', enum: ['a'] } } }
      )
    )

    expect(violation).toContain('"period"')
  })

  test('leaves a window and an unrelated query property alone', () => {
    expect(
      collectPageBindingViolations(
        analyticsPage(
          { param: 'range', default: '7d', presets: [{ id: '7d' }] },
          { query: { period: { default: 'a', enum: ['a'] } } }
        )
      )
    ).toEqual([])
  })
})
