/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeBubbleClasses } from './bubble-default-classes'

describe('bubble-default-classes', () => {
  test('uses the info-tone palette, and squares the bottom-left corner by default (start)', () => {
    const out = computeBubbleClasses()
    expect(out).toContain('bg-[var(--sv-info-bg,')
    expect(out).toContain('border-[var(--sv-info-border,')
    expect(out).toContain('text-[var(--sv-info-fg,')
    expect(out).toContain('rounded-bl-none')
    expect(out).toContain('rounded-tl-[var(--radius-md,')
    expect(out).toContain('rounded-tr-[var(--radius-md,')
    expect(out).toContain('rounded-br-[var(--radius-md,')
  })

  test('end squares the bottom-right corner instead', () => {
    const out = computeBubbleClasses({ align: 'end' })
    expect(out).toContain('rounded-br-none')
    expect(out).not.toContain('rounded-bl-none')
    expect(out).toContain('rounded-bl-[var(--radius-md,')
  })

  test('the two sides draw two different bubbles', () => {
    expect(computeBubbleClasses({ align: 'start' })).not.toBe(
      computeBubbleClasses({ align: 'end' })
    )
  })
})
