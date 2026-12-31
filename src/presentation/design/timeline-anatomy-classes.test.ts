/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as recipe from './timeline-anatomy-classes'

describe('timeline on the shadcn anatomy', () => {
  test('every part reads shadcn roles only, never a --sv-* variable', () => {
    for (const [name, classes] of Object.entries(recipe)) {
      expect(classes, name).not.toContain('--sv-')
    }
  })

  test('the Gantt sits on the card ground, edged by a ring rather than a border', () => {
    expect(recipe.TIMELINE_SHELL_CLASSES).toContain('bg-card')
    expect(recipe.TIMELINE_SHELL_CLASSES).toContain('ring-1')
    expect(recipe.TIMELINE_SHELL_CLASSES.split(' ')).not.toContain('border')
  })

  test('an uncoloured bar is primary with its label in the primary foreground', () => {
    expect(recipe.TIMELINE_BAR_CLASSES).toContain('bg-primary')
    expect(recipe.TIMELINE_BAR_CLASSES).toContain('text-primary-foreground')
  })

  test('the today rule is primary and the axis is muted', () => {
    expect(recipe.TIMELINE_TODAY_CLASSES).toContain('bg-primary')
    expect(recipe.TIMELINE_AXIS_CLASSES).toContain('text-muted-foreground')
  })

  test('the rail marks each event with a ringed primary dot on a border hairline', () => {
    expect(recipe.TIMELINE_MARKER_CLASSES).toContain('bg-primary')
    expect(recipe.TIMELINE_MARKER_CLASSES).toContain('ring-background')
    expect(recipe.TIMELINE_CONNECTOR_CLASSES).toContain('bg-border')
  })
})
