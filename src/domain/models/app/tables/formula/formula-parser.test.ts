/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseFormula } from './formula-parser'
import type { FormulaNode } from './formula-tree'

/** A tree written back fully parenthesised, so a binding reads at a glance. */
const shape = (node: FormulaNode): string => {
  switch (node.kind) {
    case 'number':
      return node.raw
    case 'text':
      return JSON.stringify(node.value)
    case 'boolean':
      return String(node.value)
    case 'blank':
      return 'NULL'
    case 'reference':
      return node.form === 'bare' ? node.name : `${node.form}:${node.name}`
    case 'binary':
      return `(${shape(node.left)} ${node.operator} ${shape(node.right)})`
    case 'unary':
      return `(${node.operator} ${shape(node.operand)})`
    case 'conditional':
      return `(${shape(node.test)} ? ${shape(node.then)} : ${shape(node.otherwise)})`
    case 'call':
      return `${node.name}(${node.args.map(shape).join(', ')})`
    default:
      return node.kind
  }
}

const read = (text: string): string => {
  const parsed = parseFormula(text)
  return parsed.ok ? shape(parsed.tree) : JSON.stringify(parsed.failure)
}

describe('parseFormula — binding powers', () => {
  test('power above multiplication, & below +, power to the left', () => {
    expect(read('base + rate * 2 ^ 2')).toBe('(base + (rate * (2 ^ 2)))')
    expect(read('2 ^ 3 ^ 2')).toBe('((2 ^ 3) ^ 2)')
    expect(read('base + rate & " EUR"')).toBe('((base + rate) & " EUR")')
    expect(read('base + 1 & "" = "4"')).toBe('(((base + 1) & "") = "4")')
  })

  test('prefix minus binds tighter than power, and ! tighter than ==', () => {
    expect(read('-base ^ 2')).toBe('((- base) ^ 2)')
    expect(read('priority >= 3 && !vip == true')).toBe('((priority >= 3) and ((! vip) = true))')
  })

  test('the SQL NOT binds loosely, OR below AND, and the conditional nests to the right', () => {
    expect(read('NOT a = b')).toBe('(not (a = b))')
    expect(read('a or b and c')).toBe('(a or (b and c))')
    expect(read('vip ? "vip" : priority > 2 ? "fast" : "normal"')).toBe(
      '(vip ? "vip" : ((priority > 2) ? "fast" : "normal"))'
    )
  })

  test('normalises the spellings of the same operator', () => {
    expect(read('a == b')).toBe('(a = b)')
    expect(read('a <> b')).toBe('(a != b)')
    expect(read('a || b')).toBe('(a || b)')
  })

  test('comparisons do not chain', () => {
    expect(read('a < b < c')).toBe(
      JSON.stringify({ kind: 'unreadable', at: 7, what: 'comparisons do not chain' })
    )
    expect(read('(a < b) = c')).toBe('((a < b) = c)')
  })
})

describe('parseFormula — forms', () => {
  test('references in braces, prop() and field(), and the method form', () => {
    expect(read('{First Name} & prop("Last Name") & field(\'city\')')).toBe(
      '((brace:First Name & prop:Last Name) & field:city)'
    )
    expect(read('title.upper()')).toBe('upper(title)')
  })

  test('the SQL forms a formula may use', () => {
    const forms = [
      "CASE WHEN a > 1 THEN 'x' ELSE 'y' END",
      "CASE status WHEN 'a' THEN 1 END",
      'CAST(qty AS TEXT)',
      'qty::double precision',
      'note IS NOT NULL',
      'code NOT IN (1, 2)',
      'n BETWEEN 1 AND 5',
      'EXTRACT(year FROM due_on)',
      'SUBSTRING(code FROM 2 FOR 3)',
      "OVERLAY(code PLACING 'x' FROM 2 FOR 1)",
      "due_on + INTERVAL '3 days'",
      'CURRENT_DATE',
      "(STRING_TO_ARRAY(items, ','))[1:2]",
      "text ~ '^a'",
    ]
    expect(forms.map((text) => parseFormula(text).ok)).toEqual(forms.map(() => true))
  })

  test('a field named like an SQL word reads as the field', () => {
    expect(parseFormula('order + 1', { fieldNames: new Set(['order']) }).ok).toBe(true)
  })

  test('cell references read as cells', () => {
    const parsed = parseFormula('SUM(A1:C3) + Sheet1!B2')
    expect(parsed.ok && parsed.tree.kind).toBe('binary')
  })
})

describe('parseFormula — what cannot be read', () => {
  test('names the token outside the vocabulary', () => {
    expect(read('(SELECT title FROM notes LIMIT 1)')).toBe(
      JSON.stringify({ kind: 'vocabulary', token: 'SELECT' })
    )
    expect(read('notes.title')).toBe(JSON.stringify({ kind: 'vocabulary', token: 'notes.title' }))
    expect(read('title; DROP TABLE notes')).toBe(JSON.stringify({ kind: 'vocabulary', token: ';' }))
    expect(read('title -- trailing')).toBe(JSON.stringify({ kind: 'vocabulary', token: '--' }))
    expect(read('$1 + 1')).toBe(JSON.stringify({ kind: 'vocabulary', token: '$1' }))
  })

  test('names where and why the grammar does not fit', () => {
    expect(read('a +')).toBe(
      JSON.stringify({ kind: 'unreadable', at: 4, what: 'an operator is missing its operand' })
    )
    expect(read('ROUND(a, 2')).toBe(
      JSON.stringify({ kind: 'unreadable', at: 6, what: 'a parenthesis is not closed' })
    )
    expect(read("a & 'b")).toBe(
      JSON.stringify({ kind: 'unreadable', at: 5, what: 'a text is not closed' })
    )
    expect(read('a b')).toBe(JSON.stringify({ kind: 'unreadable', at: 3, what: 'unexpected b' }))
    expect(read('')).toBe(
      JSON.stringify({ kind: 'unreadable', at: 1, what: 'an operator is missing its operand' })
    )
  })

  test('stops a formula of nested parentheses before the stack does', () => {
    const parsed = parseFormula(`${'('.repeat(4000)}1${')'.repeat(4000)}`)
    expect(parsed.ok ? 'read' : parsed.failure.kind).toBe('nesting')
  })
})
