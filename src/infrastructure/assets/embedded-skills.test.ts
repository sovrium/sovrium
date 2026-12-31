/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stampProductVersion } from './embedded-skills'

const SKILL = [
  '---',
  'name: sovrium-app',
  'description: Use when editing a Sovrium app.',
  'metadata:',
  '  author: sovrium',
  "  version: '1.0.0'",
  '---',
  '',
  '# Body',
  'product-version: in the body is not frontmatter',
  '',
].join('\n')

const frontmatterOf = (text: string): unknown =>
  Bun.YAML.parse(/^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '')

describe('stampProductVersion', () => {
  test('adds product-version under an existing metadata block, keeping its siblings', () => {
    expect(frontmatterOf(stampProductVersion(SKILL, '0.29.0'))).toEqual({
      name: 'sovrium-app',
      description: 'Use when editing a Sovrium app.',
      metadata: { 'product-version': '0.29.0', author: 'sovrium', version: '1.0.0' },
    })
  })

  test('replaces an existing stamp rather than adding a second one', () => {
    const once = stampProductVersion(SKILL, '0.28.0')
    const twice = stampProductVersion(once, '0.29.0')
    expect(twice.match(/product-version/g)?.length).toBe(2) // frontmatter + the body line
    expect(frontmatterOf(twice)).toMatchObject({ metadata: { 'product-version': '0.29.0' } })
  })

  test('is idempotent for the same version', () => {
    const once = stampProductVersion(SKILL, '0.29.0')
    expect(stampProductVersion(once, '0.29.0')).toBe(once)
  })

  test('adds a metadata block when the frontmatter has none', () => {
    const bare = '---\nname: x\ndescription: y\n---\nbody\n'
    expect(frontmatterOf(stampProductVersion(bare, '1.2.3'))).toEqual({
      name: 'x',
      description: 'y',
      metadata: { 'product-version': '1.2.3' },
    })
  })

  test('leaves the body byte-identical, and a file with no frontmatter untouched', () => {
    expect(
      stampProductVersion(SKILL, '0.29.0').endsWith(
        '\n# Body\nproduct-version: in the body is not frontmatter\n'
      )
    ).toBe(true)
    expect(stampProductVersion('# no header\n', '0.29.0')).toBe('# no header\n')
  })

  test('a metadata block followed by another key keeps that key outside it', () => {
    const later = '---\nname: x\nmetadata:\n  author: a\ncompatibility: z\n---\n'
    expect(frontmatterOf(stampProductVersion(later, '1.0.0'))).toEqual({
      name: 'x',
      metadata: { 'product-version': '1.0.0', author: 'a' },
      compatibility: 'z',
    })
  })
})
