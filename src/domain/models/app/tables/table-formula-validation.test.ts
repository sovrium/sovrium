/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SPECIAL_FIELDS,
  extractFieldReferences,
  validateFormulaFields,
} from './table-formula-validation'

describe('SPECIAL_FIELDS', () => {
  test('contains id', () => {
    expect(SPECIAL_FIELDS.has('id')).toBe(true)
  })

  test('contains created_at', () => {
    expect(SPECIAL_FIELDS.has('created_at')).toBe(true)
  })

  test('contains updated_at', () => {
    expect(SPECIAL_FIELDS.has('updated_at')).toBe(true)
  })

  test('contains deleted_at', () => {
    expect(SPECIAL_FIELDS.has('deleted_at')).toBe(true)
  })

  test('has exactly 4 fields', () => {
    expect(SPECIAL_FIELDS.size).toBe(4)
  })
})

describe('extractFieldReferences', () => {
  describe('When formula has simple field references', () => {
    test('Then extracts single field', () => {
      const result = extractFieldReferences('price * 2')
      expect(result).toContain('price')
    })

    test('Then extracts multiple fields', () => {
      const result = extractFieldReferences('price * quantity')
      expect(result).toContain('price')
      expect(result).toContain('quantity')
    })

    test('Then extracts fields with underscores', () => {
      const result = extractFieldReferences('unit_price + tax_rate')
      expect(result).toContain('unit_price')
      expect(result).toContain('tax_rate')
    })

    test('Then extracts fields with numbers', () => {
      const result = extractFieldReferences('field1 + field2')
      expect(result).toContain('field1')
      expect(result).toContain('field2')
    })
  })

  describe('When formula has string literals', () => {
    test('Then excludes single-quoted string content', () => {
      const result = extractFieldReferences("STRPOS(content, 'World')")
      expect(result).toContain('content')
      expect(result).not.toContain('world')
    })

    test('Then excludes double-quoted string content', () => {
      const result = extractFieldReferences('CONCAT(name, " - ", title)')
      expect(result).toContain('name')
      expect(result).toContain('title')
    })
  })

  describe('When formula has SQL functions', () => {
    test('Then excludes COALESCE keyword', () => {
      const result = extractFieldReferences('COALESCE(value, 0)')
      expect(result).toContain('value')
      expect(result).not.toContain('coalesce')
    })

    test('Then excludes UPPER keyword', () => {
      const result = extractFieldReferences('UPPER(name)')
      expect(result).toContain('name')
      expect(result).not.toContain('upper')
    })

    test('Then excludes ROUND keyword', () => {
      const result = extractFieldReferences('ROUND(price, 2)')
      expect(result).toContain('price')
      expect(result).not.toContain('round')
    })

    test('Then excludes CONCAT keyword', () => {
      const result = extractFieldReferences('CONCAT(first_name, last_name)')
      expect(result).toContain('first_name')
      expect(result).toContain('last_name')
      expect(result).not.toContain('concat')
    })
  })

  describe('When formula is complex', () => {
    test('Then handles nested functions', () => {
      const result = extractFieldReferences('ROUND(COALESCE(price, 0) * quantity, 2)')
      expect(result).toContain('price')
      expect(result).toContain('quantity')
      expect(result).not.toContain('round')
      expect(result).not.toContain('coalesce')
    })

    test('Then handles CASE expressions', () => {
      const result = extractFieldReferences('CASE WHEN status THEN amount ELSE 0 END')
      expect(result).toContain('status')
      expect(result).toContain('amount')
      expect(result).not.toContain('case')
      expect(result).not.toContain('when')
      expect(result).not.toContain('then')
      expect(result).not.toContain('else')
      expect(result).not.toContain('end')
    })
  })
})

describe('validateFormulaFields', () => {
  describe('When no formula fields exist', () => {
    test('Then returns undefined for empty fields', () => {
      const result = validateFormulaFields([])
      expect(result).toBeUndefined()
    })

    test('Then returns undefined for non-formula fields only', () => {
      const result = validateFormulaFields([
        { name: 'name', type: 'single-line-text' },
        { name: 'price', type: 'decimal' },
      ])
      expect(result).toBeUndefined()
    })
  })

  describe('When formula syntax is invalid', () => {
    test('Then returns error for consecutive operators', () => {
      const result = validateFormulaFields([
        { name: 'bad_formula', type: 'formula', formula: 'price * * 2' },
      ])
      expect(result).toEqual({
        message: 'Invalid formula syntax: consecutive operators detected',
        path: ['fields'],
      })
    })

    test('Then returns error for unmatched parentheses (open)', () => {
      const result = validateFormulaFields([
        { name: 'bad_formula', type: 'formula', formula: 'ROUND(price' },
      ])
      expect(result).toEqual({
        message: 'Invalid formula syntax: unmatched parentheses',
        path: ['fields'],
      })
    })

    test('Then returns error for unmatched parentheses (close)', () => {
      const result = validateFormulaFields([
        { name: 'bad_formula', type: 'formula', formula: 'price)' },
      ])
      expect(result).toEqual({
        message: 'Invalid formula syntax: unmatched parentheses',
        path: ['fields'],
      })
    })

    test('Then returns error for empty parentheses', () => {
      const result = validateFormulaFields([
        { name: 'bad_formula', type: 'formula', formula: 'FUNC()' },
      ])
      expect(result).toEqual({
        message: 'Invalid formula syntax: empty parentheses',
        path: ['fields'],
      })
    })

    test('Then allows operators in string literals', () => {
      const result = validateFormulaFields([
        { name: 'text', type: 'single-line-text' },
        { name: 'good_formula', type: 'formula', formula: "CONCAT(text, ' + ')" },
      ])
      expect(result).toBeUndefined()
    })
    test('Then allows empty parentheses inside a string literal', () => {
      const result = validateFormulaFields([
        { name: 'title', type: 'single-line-text' },
        { name: 'label', type: 'formula', formula: "title || ' ()'" },
      ])
      expect(result).toBeUndefined()
    })

    test('Then allows an unbalanced parenthesis inside a string literal', () => {
      const result = validateFormulaFields([
        { name: 'title', type: 'single-line-text' },
        { name: 'opened', type: 'formula', formula: "'(' || title" },
        { name: 'closed', type: 'formula', formula: 'title || ")"' },
      ])
      expect(result).toBeUndefined()
    })

    test('Then still refuses an unmatched parenthesis outside the quoted text', () => {
      const result = validateFormulaFields([
        { name: 'title', type: 'single-line-text' },
        { name: 'bad_formula', type: 'formula', formula: "UPPER(title || ')'" },
      ])
      expect(result).toEqual({
        message: 'Invalid formula syntax: unmatched parentheses',
        path: ['fields'],
      })
    })

    test('Then does not read a call with a quoted argument as an empty call', () => {
      const result = validateFormulaFields([
        { name: 'title', type: 'single-line-text' },
        { name: 'good_formula', type: 'formula', formula: "UPPER('') || LOWER('()')" },
      ])
      expect(result).toBeUndefined()
    })
  })

  describe('When formula references non-existent fields', () => {
    test('Then returns error for unknown field', () => {
      const result = validateFormulaFields([
        { name: 'total', type: 'formula', formula: 'missing_field * 2' },
      ])
      expect(result).toEqual({
        message:
          "Invalid field reference: field 'missing_field' not found in formula 'missing_field * 2'",
        path: ['fields'],
      })
    })

    test('Then allows reference to existing fields', () => {
      const result = validateFormulaFields([
        { name: 'price', type: 'decimal' },
        { name: 'quantity', type: 'integer' },
        { name: 'total', type: 'formula', formula: 'price * quantity' },
      ])
      expect(result).toBeUndefined()
    })

    test('Then allows reference to special fields', () => {
      const result = validateFormulaFields([
        {
          name: 'age_days',
          type: 'formula',
          formula: 'EXTRACT(DAY FROM current_timestamp - created_at)',
        },
      ])
      expect(result).toBeUndefined()
    })
  })

  describe('When formula has circular dependencies', () => {
    test('Then returns error for self-reference', () => {
      const result = validateFormulaFields([{ name: 'a', type: 'formula', formula: 'a + 1' }])
      expect(result?.message).toContain('Circular dependency detected')
      expect(result?.path).toEqual(['fields'])
    })

    test('Then returns error for mutual reference (A -> B -> A)', () => {
      const result = validateFormulaFields([
        { name: 'a', type: 'formula', formula: 'b + 1' },
        { name: 'b', type: 'formula', formula: 'a + 1' },
      ])
      expect(result?.message).toContain('Circular dependency detected')
    })

    test('Then returns error for transitive cycle (A -> B -> C -> A)', () => {
      const result = validateFormulaFields([
        { name: 'a', type: 'formula', formula: 'b + 1' },
        { name: 'b', type: 'formula', formula: 'c + 1' },
        { name: 'c', type: 'formula', formula: 'a + 1' },
      ])
      expect(result?.message).toContain('Circular dependency detected')
    })

    test('Then allows non-circular formula chains', () => {
      const result = validateFormulaFields([
        { name: 'base', type: 'decimal' },
        { name: 'a', type: 'formula', formula: 'base * 2' },
        { name: 'b', type: 'formula', formula: 'a + 10' },
        { name: 'c', type: 'formula', formula: 'b / 2' },
      ])
      expect(result).toBeUndefined()
    })
  })

  describe('When validation order matters', () => {
    test('Then syntax errors are reported before field reference errors', () => {
      const result = validateFormulaFields([
        { name: 'bad', type: 'formula', formula: 'missing * * 2' },
      ])
      // Syntax error (consecutive operators) should come before field reference error
      expect(result?.message).toContain('consecutive operators')
    })

    test('Then field reference errors are reported before circular dependency errors', () => {
      const result = validateFormulaFields([{ name: 'a', type: 'formula', formula: 'missing + a' }])
      // Field reference error should come before circular dependency detection
      expect(result?.message).toContain('not found in formula')
    })
  })
})

/** The refusal a customer table with one formula reads, if any. */
const refusalOf = (formula: string) =>
  validateFormulaFields([
    { name: 'phone', type: 'single-line-text' },
    { name: 'flatten', type: 'single-line-text' },
    { name: 'filled', type: 'formula', formula },
  ])?.message

describe('validateFormulaFields — functions neither engine runs', () => {
  test('refuses COUNTA in any case, naming the field and pointing to a rollup', () => {
    const message = refusalOf('COUNTA(phone)')
    expect(message).toContain("Formula field 'filled' calls counta()")
    expect(message).toContain('neither SQLite nor PostgreSQL')
    expect(message).toContain('rollup')
    expect(refusalOf('countall (phone)')).toContain('countall()')
  })

  test('refuses date_diff and date_sub with their portable answers', () => {
    expect(refusalOf('date_diff(phone, phone)')).toContain('days_between')
    expect(refusalOf('DATE_SUB(phone, 3)')).toContain('add_days')
  })

  test('refuses flatten as a call, but a field named flatten stays a field', () => {
    expect(refusalOf('flatten(phone)')).toContain('nothing to flatten')
    expect(refusalOf("flatten || '!'")).toBeUndefined()
  })

  test('ignores a refused name inside a string literal or as a qualified name', () => {
    expect(refusalOf("CONCAT('counta(x)', phone)")).toBeUndefined()
    expect(refusalOf('t.counta(phone)')).not.toContain('counta()')
  })

  test('keeps a refused name out of field references', () => {
    expect(extractFieldReferences('COUNTA(phone)')).toEqual(['phone'])
  })
})

const invoices = (net: string, gross: string) => [
  { name: 'amount', type: 'decimal' },
  { name: 'net', type: 'formula', formula: net },
  { name: 'gross', type: 'formula', formula: gross },
]

/** `count` formulas f0..f(count-1), each reading the next in double quotes; the last reads `last`. */
const quotedChain = (count: number, last: string) => [
  { name: 'amount', type: 'decimal' },
  ...Array.from({ length: count }, (_, index) => ({
    name: `f${index}`,
    type: 'formula',
    formula: index === count - 1 ? last : `"f${index + 1}" + 1`,
  })),
]

describe('validateFormulaFields — a circle however its formulas name each other', () => {
  test('refuses two formulas reading each other in double quotes, with the bare sentence', () => {
    const quoted = validateFormulaFields(invoices('"gross" / 1.2', '"net" * 1.2'))?.message
    const bare = validateFormulaFields(invoices('gross / 1.2', 'net * 1.2'))?.message
    expect(quoted).toBe('Circular dependency detected in formula fields: net -> gross')
    expect(quoted).toBe(bare)
    expect(validateFormulaFields(invoices('"GROSS" / 1.2', '"Net" * 1.2'))?.message).toBe(bare)
  })

  test('refuses two formulas reading each other in braces', () => {
    expect(validateFormulaFields(invoices('{gross} / 1.2', '{ net } * 1.2'))?.message).toBe(
      'Circular dependency detected in formula fields: net -> gross'
    )
  })

  test('never reads a call name or a text literal as a reference', () => {
    expect(validateFormulaFields(invoices("'gross' || amount", '"net" * 1.2'))).toBeUndefined()
    expect(validateFormulaFields(invoices('"gross"(amount)', '"net" * 1.2'))).toBeUndefined()
  })

  test('accepts a chain read in double quotes', () => {
    expect(validateFormulaFields(invoices('amount', '"net" * 1.2'))).toBeUndefined()
    expect(validateFormulaFields(quotedChain(500, 'amount'))).toBeUndefined()
  })

  test('refuses a 500-formula circle read in double quotes, in linear time', () => {
    const started = performance.now()
    const message = validateFormulaFields(quotedChain(500, '"f0" + 1'))?.message
    const elapsed = performance.now() - started
    expect(message?.startsWith('Circular dependency detected in formula fields: f0 -> f499')).toBe(
      true
    )
    expect(message?.split(' -> ')).toHaveLength(500)
    // Generous: the walk takes a few milliseconds; a walk growing with its
    // paths takes seconds at this size
    expect(elapsed).toBeLessThan(1000)
  })
})
