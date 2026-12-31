/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_SHADCN_LIGHT_VALUES } from '@/domain/models/app/design/default-design.generated'
import { generateDarkKeptColors } from './dark-kept-colors'

describe('generateDarkKeptColors', () => {
  test('keeps a declared primary and accent in dark, with the inks the light scheme derived', () => {
    const css = generateDarkKeptColors({ primary: '#7c4a1e', accent: '#f5efe6' }, undefined)
    expect(css.startsWith("html:is(.dark, [data-theme='dark']) {")).toBe(true)
    expect(css).toContain('--primary: #7c4a1e;')
    expect(css).toContain('--accent: #f5efe6;')
    // White reads on the brown, near-black on the cream: the light scheme's own choice
    expect(css).toContain('--primary-foreground: #ffffff;')
    expect(css).toContain('--accent-foreground: #09090b;')
  })

  test('keeps the platform light foreground for a kept role nothing derives an ink for', () => {
    const css = generateDarkKeptColors({ 'sidebar-primary': '#0f766e' }, undefined)
    expect(css).toContain(
      `--sidebar-primary-foreground: ${DEFAULT_SHADCN_LIGHT_VALUES['sidebar-primary-foreground']};`
    )
  })

  test('leaves a token with a dark value, and a declared foreground, to the author', () => {
    const css = generateDarkKeptColors(
      { primary: '#7c4a1e', accent: '#f5efe6', 'accent-foreground': '#3b2a1a' },
      { primary: '#d9a46c', 'accent-foreground': '#1f140b' }
    )
    expect(css).not.toContain('--primary: ')
    expect(css).not.toContain('--primary-foreground')
    expect(css).toContain('--accent: #f5efe6;')
    expect(css).not.toContain('--accent-foreground')
  })

  test('keeps a declared light foreground that has no dark value', () => {
    const css = generateDarkKeptColors({ accent: '#f5efe6', 'accent-foreground': '#3b2a1a' }, {})
    expect(css).toContain('--accent-foreground: #3b2a1a;')
    expect(css.match(/--accent-foreground:/g)).toHaveLength(1)
  })

  test('leaves the neutral roles to the platform dark cascade', () => {
    const css = generateDarkKeptColors(
      { background: '#ffffff', 'foreground-muted': '#555555', border: '#e5e5e5' },
      {}
    )
    expect(css).toBe('')
  })

  test('a declared foreground follows its surface: a primary given a dark value takes the dark text', () => {
    const css = generateDarkKeptColors(
      { primary: '#0f766e', 'primary-foreground': '#f0fdfa' },
      { primary: '#5eead4' }
    )
    expect(css).toBe('')
  })

  test('emits nothing when every declared colour has a dark value', () => {
    expect(generateDarkKeptColors({ primary: '#0f766e' }, { primary: '#5eead4' })).toBe('')
    expect(generateDarkKeptColors(undefined, undefined)).toBe('')
  })

  test('lands under the selector it is given', () => {
    expect(generateDarkKeptColors({ primary: '#7c4a1e' }, undefined, '.scope.dark')).toMatch(
      /^\.scope\.dark \{/
    )
  })
})
