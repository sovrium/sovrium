/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tokenize } from './formula-tokenizer'

const kinds = (text: string) => tokenize(text).map((token) => [token.kind, token.value])

describe('tokenize', () => {
  test('reads numbers, names, operators and both quotes', () => {
    expect(kinds('price * 1.5 <= \'it\'\'s\' & "say \\"hi\\""')).toEqual([
      ['name', 'price'],
      ['operator', '*'],
      ['number', '1.5'],
      ['operator', '<='],
      ['text', "it's"],
      ['operator', '&'],
      ['text', 'say "hi"'],
    ])
  })

  test('reads a backslash literally in single quotes', () => {
    expect(kinds("'a\\1'")).toEqual([['text', 'a\\1']])
  })

  test('reads a name in braces and the numbers a spreadsheet writes', () => {
    expect(kinds('{Unit Price} + .5 + 1e3')).toEqual([
      ['brace', 'Unit Price'],
      ['operator', '+'],
      ['number', '.5'],
      ['operator', '+'],
      ['number', '1e3'],
    ])
  })

  test('marks what the reader refuses, and what it cannot read', () => {
    expect(
      tokenize('a; b -- c /* d $1')
        .filter((token) => token.kind === 'refused')
        .map((token) => token.raw)
    ).toEqual([';', '--', '/*', '$1'])
    expect(tokenize("a & 'open").at(-1)?.kind).toBe('unclosed-text')
    expect(tokenize('a # b')[1]).toEqual({ kind: 'unexpected', raw: '#', value: '#', at: 3 })
  })

  test('counts positions in characters, an emoji being one', () => {
    expect(tokenize("'😀' & x").at(-1)?.at).toBe(7)
  })
})
