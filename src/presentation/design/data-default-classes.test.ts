/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeChartShellClasses } from './data-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('data-default-classes', () => {
  test('chart shell paints surface chrome with bg + border + radius + padding', () => {
    const out = computeChartShellClasses()
    expect(out).toContain('bg-background')
    expect(out).toContain('border-border')
    expect(out).toContain('rounded-[var(--radius-md,')
    expect(paddingUtilities(out).length).toBeGreaterThan(0)
  })
})
