/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps the comment scanner from reading code as prose, or prose as code.
 *
 * Both directions are real failures with different costs. Reading CODE as prose
 * lets the rewriter change a string literal, which is a silent behaviour change
 * in a test. Reading PROSE as code makes the gate blind to the corpus it was
 * added to cover, which is the failure this whole extension exists to close.
 */

import { describe, expect, test } from 'bun:test'
import { commentText, rewriteComments } from './spec-comments'

const texts = (source: string): readonly string[] => commentText(source).map((c) => c.text)
const upper = (text: string): string => text.toUpperCase()

describe('what counts as comment prose', () => {
  test('a line comment', () => {
    expect(texts('const a = 1 // see src/index.ts')).toEqual([' see src/index.ts'])
  })

  test('a block comment on one line', () => {
    expect(texts('const a = /* src/index.ts */ 1')).toEqual([' src/index.ts '])
  })

  test('a block comment across lines yields one span per line', () => {
    expect(commentText('/**\n * see src/index.ts\n */\nconst a = 1').map((c) => c.line)).toEqual([
      1, 2, 3,
    ])
  })

  test('two comments on one line are both found', () => {
    expect(texts('/* a */ const x = 1 // b')).toEqual([' a ', ' b'])
  })

  test('code after a closed block comment is still code', () => {
    expect(texts("/* a */ const x = 'http://y' // b")).toEqual([' a ', ' b'])
  })
})

describe('what is NOT comment prose', () => {
  test('a URL in a string does not open a comment', () => {
    // The measured shape: without quote tracking the rest of this line reads as
    // prose, and the rewriter would then edit inside a string literal.
    expect(texts("const url = 'http://example.com/src/a.ts'")).toEqual([])
  })

  test('a double-quoted and a template string alike', () => {
    expect(texts('const a = "//src/a.ts"')).toEqual([])
    expect(texts('const a = `//src/a.ts`')).toEqual([])
  })

  test('an escaped quote does not end the string early', () => {
    expect(texts("const a = 'it\\'s //src/a.ts'")).toEqual([])
  })

  test('a comment AFTER a string is still a comment', () => {
    expect(texts("const a = 'x' // src/a.ts")).toEqual([' src/a.ts'])
  })
})

describe('rewriteComments', () => {
  test('changes the comment and leaves the code alone', () => {
    expect(rewriteComments("expect(x).toBe('src/a') // src/a", upper)).toBe(
      "expect(x).toBe('src/a') // SRC/A"
    )
  })

  test('a skipped line is left exactly as written', () => {
    // This is how the `Source:` header stays owned by its own gate: the rewriter
    // hands those line numbers in, and they come back untouched.
    expect(rewriteComments('// a\n// b', upper, new Set([1]))).toBe('// a\n// B')
  })

  test('two spans on one line both apply, and the columns do not slide', () => {
    // Applied right-to-left. A left-to-right pass whose first replacement
    // changed length would splice the second span at the wrong offset.
    expect(rewriteComments('/* aa */ x /* bb */', (t) => t.trim())).toBe('/*aa*/ x /*bb*/')
  })

  test('a source with no comments is returned byte-identical', () => {
    const source = "const a = 1\nconst b = 'x'\n"
    expect(rewriteComments(source, upper)).toBe(source)
  })
})
