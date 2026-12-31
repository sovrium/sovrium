/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { lexFormula } from './lexer-service'

const kinds = (dialect: 'airtable' | 'notion', source: string) => {
  const lexed = lexFormula(dialect, source)
  return lexed.ok ? lexed.tokens : []
}

describe('lexFormula', () => {
  test('reads Airtable braces as one field token, spaces and all', () => {
    expect(kinds('airtable', '{Unit Price} * {fldX9kQ2vLmN7abcd}')).toEqual([
      { kind: 'field', ref: 'Unit Price' },
      { kind: 'operator', text: '*' },
      { kind: 'field', ref: 'fldX9kQ2vLmN7abcd' },
      { kind: 'end' },
    ])
  })

  test('reads a Notion block-property reference as a field token keyed by its id', () => {
    expect(kinds('notion', '{{notion:block_property:BtVS:0000:abcd}}')[0]).toEqual({
      kind: 'field',
      ref: 'BtVS',
    })
  })

  test('decodes both quote styles and backslash escapes', () => {
    expect(kinds('airtable', String.raw`"say \"hi\"\n" & 'it\'s'`)).toEqual([
      { kind: 'string', value: 'say "hi"\n' },
      { kind: 'operator', text: '&' },
      { kind: 'string', value: "it's" },
      { kind: 'end' },
    ])
  })

  test('reads two-character operators before one-character ones', () => {
    const operators = kinds('notion', 'a <= b != c && d')
      .filter((token) => token.kind === 'operator')
      .map((token) => (token.kind === 'operator' ? token.text : ''))
    expect(operators).toEqual(['<=', '!=', '&&'])
  })

  test('reads decimals and exponents as numbers', () => {
    expect(kinds('airtable', '1.5e3')[0]).toEqual({ kind: 'number', text: '1.5e3', value: 1500 })
  })

  test('stops on an unreadable character, naming where', () => {
    expect(lexFormula('airtable', '1 # 2')).toEqual({
      ok: false,
      reason: 'Unreadable formula text at character 3: "# 2"',
    })
  })

  test('refuses an unterminated string and a brace in Notion', () => {
    expect(lexFormula('airtable', '"open').ok).toBe(false)
    expect(lexFormula('notion', '{Name}').ok).toBe(false)
  })
})
