/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shell unlock's second rule and its self-check. The first rule's
 * declarations are pinned in `capture-console.test.ts`, where they were born.
 */

import { describe, expect, test } from 'bun:test'
import { UNLOCK_CSS, unlockFailed } from './browser-context'

const ruleFor = (selector: string): string =>
  UNLOCK_CSS.split('}').find((chunk) => chunk.trim().startsWith(selector)) ?? ''

describe('UNLOCK_CSS — the .h-svh shell root', () => {
  test('frees the root that clips the console scroller, in longhands', () => {
    const rule = ruleFor('.h-svh')
    expect(rule).toContain('height: auto !important')
    expect(rule).toContain('max-height: none !important')
    expect(rule).toContain('overflow-y: visible !important')
    expect(rule).toContain('overflow-x: visible !important')
    expect(rule).not.toMatch(/(^|[\s;{])overflow\s*:/)
  })

  test('keeps the first rule and its four selectors', () => {
    expect(UNLOCK_CSS.split('{')[0]).toContain('#admin-surface-content')
    expect(UNLOCK_CSS.split('{')[0]).toContain('.h-screen')
  })
})

describe('unlockFailed', () => {
  test('one viewport of document over a longer scroller is a failed unlock', () => {
    expect(unlockFailed({ documentHeight: 844, viewportHeight: 844, scrollerHeight: 2477 })).toBe(
      true
    )
  })

  test('a document that grew, a page that fits, or no console scroller are fine', () => {
    expect(unlockFailed({ documentHeight: 2477, viewportHeight: 844, scrollerHeight: 2477 })).toBe(
      false
    )
    expect(unlockFailed({ documentHeight: 900, viewportHeight: 900, scrollerHeight: 900 })).toBe(
      false
    )
    expect(unlockFailed({ documentHeight: 900, viewportHeight: 900 })).toBe(false)
  })
})
