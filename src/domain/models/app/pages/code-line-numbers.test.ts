/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { codeLineNumbers } from './code-line-numbers'

describe('codeLineNumbers', () => {
  test('should number every line of a multi-line snippet from one', () => {
    // The exact block a pages content spec numbers, which is deliberately
    // written WITHOUT a trailing newline so its expected count is unambiguous.
    expect(codeLineNumbers('name: hello-world\npages:\n  - name: home')).toEqual([1, 2, 3])
  })

  test('should number a single line', () => {
    expect(codeLineNumbers('sovrium start')).toEqual([1])
  })

  test('should drop exactly ONE trailing newline, because it renders no line', () => {
    // A `<pre>` renders no final empty line box and Shiki emits no `.line` span
    // for one, so counting the raw split would hang a number beside nothing and
    // the gutter would fall out of step with the code from the last line down.
    expect(codeLineNumbers('a\nb\n')).toEqual([1, 2])
  })

  test('should keep a deliberate blank last line, which a second newline means', () => {
    // Only ONE trailing newline is the terminator; the one before it is a real
    // empty line the author wrote, and it is rendered, so it is numbered.
    expect(codeLineNumbers('a\nb\n\n')).toEqual([1, 2, 3])
  })

  test('should number interior blank lines like any other', () => {
    expect(codeLineNumbers('a\n\nc')).toEqual([1, 2, 3])
  })

  test('should draw no gutter when there is no literal string content', () => {
    // A children-based `code` block has no string to split, and numbers guessed
    // at from rendered children would number the wrong things.
    expect(codeLineNumbers(undefined)).toEqual([])
    expect(codeLineNumbers('')).toEqual([])
  })

  test('should count from startLine, so an excerpt keeps the numbers of its file', () => {
    expect(codeLineNumbers('a\nb\nc', 40)).toEqual([40, 41, 42])
  })
})
