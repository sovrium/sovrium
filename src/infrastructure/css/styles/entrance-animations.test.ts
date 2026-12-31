/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EntranceAnimationTypeSchema } from '@/domain/models/app/pages/components/interactions/entrance'
import { ScrollAnimationSchema } from '@/domain/models/app/pages/components/interactions/scroll'
import { generateEntranceAnimationCSS } from './entrance-animations'

describe('generateEntranceAnimationCSS', () => {
  const css = generateEntranceAnimationCSS()

  test('every entrance and scroll animation the schema accepts has a rule', () => {
    const names = new Set([
      ...EntranceAnimationTypeSchema.literals,
      ...ScrollAnimationSchema.literals,
    ])
    for (const name of names) expect(css).toContain(`.animate-${name} {`)
  })

  test('each rule runs tw-animate-css, never a keyframe of its own', () => {
    expect(css).not.toContain('@keyframes')
    for (const line of css.split('\n').filter((l) => l.startsWith('.animate-'))) {
      expect(line).toContain('@apply animate-in')
    }
  })

  test('the directions enter from the side their name says', () => {
    expect(css).toContain('.animate-fadeInUp { @apply animate-in fade-in slide-in-from-bottom-4; }')
    expect(css).toContain('.animate-fadeInLeft { @apply animate-in fade-in slide-in-from-left-4; }')
    expect(css).toContain('.animate-zoomIn { @apply animate-in fade-in zoom-in-95; }')
  })
})
