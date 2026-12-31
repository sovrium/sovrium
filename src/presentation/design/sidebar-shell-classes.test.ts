/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeSidebarShellDrawerTriggerClasses } from './sidebar-shell-classes'

describe('computeSidebarShellDrawerTriggerClasses', () => {
  test('draws the icon alone, its word kept for screen readers, by default', () => {
    const classes = computeSidebarShellDrawerTriggerClasses().split(' ')
    expect(classes).toContain('[&>span]:sr-only')
    expect(classes).toContain('size-7')
  })

  test('with showLabel, draws the word and sizes the button to fit it', () => {
    const classes = computeSidebarShellDrawerTriggerClasses({ showLabel: true }).split(' ')
    expect(classes).not.toContain('[&>span]:sr-only')
    expect(classes).not.toContain('size-7')
    expect(classes).toContain('h-7')
  })
})
