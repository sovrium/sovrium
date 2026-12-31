/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computePreviewCaptionClasses,
  computePreviewRootClasses,
  computePreviewStageClasses,
  computePreviewValueClasses,
} from './preview-default-classes'

describe('preview-default-classes', () => {
  test('the readout and the caption read in the muted foreground', () => {
    expect(computePreviewValueClasses()).toContain('text-muted-foreground')
    expect(computePreviewCaptionClasses()).toContain('text-muted-foreground')
  })

  test('the stage is a bordered card surface', () => {
    const stage = computePreviewStageClasses()
    expect(stage).toContain('bg-card')
    expect(stage).toContain('border-border')
    expect(stage).toContain('rounded-md')
  })

  test('no part reads a retired design variable', () => {
    for (const classes of [
      computePreviewRootClasses(),
      computePreviewValueClasses(),
      computePreviewStageClasses(),
      computePreviewCaptionClasses(),
    ]) {
      expect(classes).not.toContain('var(--')
    }
  })
})
