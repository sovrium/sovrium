/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveFrontmatterReferences } from './frontmatter-reference-service'

const frontmatter = { title: 'Introduction', description: 'How a file becomes a page.' }

describe('resolveFrontmatterReferences', () => {
  test('resolves a value that is one reference', () => {
    expect(resolveFrontmatterReferences('$frontmatter.description', frontmatter)).toBe(
      'How a file becomes a page.'
    )
  })

  test('resolves a reference inside a longer value', () => {
    expect(resolveFrontmatterReferences('$frontmatter.title · Docs', frontmatter)).toBe(
      'Introduction · Docs'
    )
  })

  test('resolves every reference in the value', () => {
    expect(
      resolveFrontmatterReferences('$frontmatter.title: $frontmatter.description', frontmatter)
    ).toBe('Introduction: How a file becomes a page.')
  })

  test('reads a hyphenated key, and stops at punctuation after it', () => {
    expect(
      resolveFrontmatterReferences('$frontmatter.sidebar-label, more', { 'sidebar-label': 'Intro' })
    ).toBe('Intro, more')
  })

  test('drops a reference to a key the file does not declare', () => {
    expect(resolveFrontmatterReferences('$frontmatter.author', frontmatter)).toBe('')
  })

  test('drops every reference without frontmatter, keeping the rest of the value', () => {
    expect(resolveFrontmatterReferences('$frontmatter.title · Docs', undefined)).toBe(' · Docs')
  })

  test('leaves a value with no reference untouched', () => {
    expect(resolveFrontmatterReferences('Docs', frontmatter)).toBe('Docs')
  })
})
