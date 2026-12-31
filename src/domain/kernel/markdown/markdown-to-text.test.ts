/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { markdownToText } from './markdown-to-text'

describe('markdownToText', () => {
  test('strips ATX heading markers but keeps the heading text', () => {
    const result = markdownToText('# User Guide\n\n## Getting Started\n\nContent here.')
    expect(result).not.toContain('#')
    expect(result).toContain('User Guide')
    expect(result).toContain('Getting Started')
    expect(result).toContain('Content here.')
  })

  test('strips bold and italic emphasis markers', () => {
    const result = markdownToText('Follow these **steps** and _read_ carefully.')
    expect(result).not.toContain('**')
    expect(result).not.toContain('_')
    expect(result).toContain('steps')
    expect(result).toContain('read')
  })

  test('unwraps links to their text', () => {
    const result = markdownToText('See [the docs](https://example.com/docs) for details.')
    expect(result).not.toContain('](')
    expect(result).not.toContain('https://example.com')
    expect(result).toContain('the docs')
  })

  test('unwraps images to their alt text', () => {
    const result = markdownToText('![Architecture diagram](/img/arch.png)')
    expect(result).toBe('Architecture diagram')
  })

  test('strips ordered and unordered list markers', () => {
    const result = markdownToText(
      '- Create an account\n- Set up workspace\n1. Step one\n2. Step two'
    )
    expect(result).toContain('Create an account')
    expect(result).toContain('Step one')
    expect(result).not.toMatch(/^- /m)
    expect(result).not.toMatch(/^\d+\. /m)
  })

  test('unwraps inline code and fenced code blocks', () => {
    const result = markdownToText('Run `bun install` first.\n\n```ts\nconst x = 1\n```')
    expect(result).not.toContain('`')
    expect(result).toContain('bun install')
    expect(result).toContain('const x = 1')
  })

  test('strips blockquote markers', () => {
    const result = markdownToText('> An important note about configuration.')
    expect(result).not.toContain('>')
    expect(result).toContain('An important note about configuration.')
  })

  test('collapses excess blank lines and trims', () => {
    const result = markdownToText('\n\n# Title\n\n\n\n\nBody\n\n\n')
    expect(result).toBe('Title\n\nBody')
  })

  test('leaves plain prose unchanged', () => {
    const result = markdownToText('Just plain text with no formatting.')
    expect(result).toBe('Just plain text with no formatting.')
  })
})
