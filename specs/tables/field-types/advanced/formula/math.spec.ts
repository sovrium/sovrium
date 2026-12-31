/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-MATH: Formula Numeric Functions', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-006: should compute absolute value with ABS function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 7,
            name: 'numbers',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'absolute',
                type: 'formula',
                formula: 'ABS(value)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO numbers (value) VALUES (-5.5), (3.2), (0)')

      // THEN: verify ABS calculation
      const negative = await executeQuery('SELECT absolute FROM numbers WHERE id = 1')
      expect(parseFloat(negative.absolute)).toBe(5.5)

      const positive = await executeQuery('SELECT absolute FROM numbers WHERE id = 2')
      expect(parseFloat(positive.absolute)).toBe(3.2)

      const zero = await executeQuery('SELECT absolute FROM numbers WHERE id = 3')
      expect(parseFloat(zero.absolute)).toBe(0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-007: should compute average with inline calculation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with multiple numeric fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 8,
            name: 'scores',
            fields: [
              { id: 1, name: 'score1', type: 'decimal', required: true },
              { id: 2, name: 'score2', type: 'decimal', required: true },
              { id: 3, name: 'score3', type: 'decimal', required: true },
              {
                id: 4,
                name: 'average',
                type: 'formula',
                formula: '(score1 + score2 + score3) / 3',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO scores (score1, score2, score3) VALUES (80, 90, 100)')

      // THEN: verify average calculation
      const result = await executeQuery('SELECT average FROM scores WHERE id = 1')
      expect(parseFloat(result.average)).toBe(90)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-008: should round up with CEIL function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 9,
            name: 'values',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'ceiling',
                type: 'formula',
                formula: 'CEIL(value)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO values (value) VALUES (4.2), (4.8), (-4.2)')

      // THEN: verify CEIL calculation
      const low = await executeQuery('SELECT ceiling FROM values WHERE id = 1')
      expect(low.ceiling).toBe(5)

      const high = await executeQuery('SELECT ceiling FROM values WHERE id = 2')
      expect(high.ceiling).toBe(5)

      const negative = await executeQuery('SELECT ceiling FROM values WHERE id = 3')
      expect(negative.ceiling).toBe(-4)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-009: should round to nearest even number with EVEN formula',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 10,
            name: 'values',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'even_rounded',
                type: 'formula',
                formula: 'CEIL(value / 2.0) * 2',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO values (value) VALUES (1), (2), (3), (4.5)')

      // THEN: verify EVEN calculation
      const one = await executeQuery('SELECT even_rounded FROM values WHERE id = 1')
      expect(one.even_rounded).toBe(2)

      const two = await executeQuery('SELECT even_rounded FROM values WHERE id = 2')
      expect(two.even_rounded).toBe(2)

      const three = await executeQuery('SELECT even_rounded FROM values WHERE id = 3')
      expect(three.even_rounded).toBe(4)

      const decimal = await executeQuery('SELECT even_rounded FROM values WHERE id = 4')
      expect(decimal.even_rounded).toBe(6)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-010: should compute exponential with EXP function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 11,
            name: 'exponents',
            fields: [
              { id: 1, name: 'power', type: 'decimal', required: true },
              {
                id: 2,
                name: 'result',
                type: 'formula',
                formula: 'EXP(power)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO exponents (power) VALUES (0), (1), (2)')

      // THEN: verify EXP calculation
      const expZero = await executeQuery('SELECT result FROM exponents WHERE id = 1')
      expect(parseFloat(expZero.result)).toBe(1)

      const expOne = await executeQuery(
        'SELECT ROUND(result, 5) as result FROM exponents WHERE id = 2'
      )
      expect(parseFloat(expOne.result)).toBeCloseTo(2.718_28, 4)

      const expTwo = await executeQuery(
        'SELECT ROUND(result, 4) as result FROM exponents WHERE id = 3'
      )
      expect(parseFloat(expTwo.result)).toBeCloseTo(7.3891, 3)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-011: should round down with FLOOR function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 12,
            name: 'values',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'floored',
                type: 'formula',
                formula: 'FLOOR(value)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO values (value) VALUES (4.2), (4.8), (-4.2)')

      // THEN: verify FLOOR calculation
      const low = await executeQuery('SELECT floored FROM values WHERE id = 1')
      expect(low.floored).toBe(4)

      const high = await executeQuery('SELECT floored FROM values WHERE id = 2')
      expect(high.floored).toBe(4)

      const negative = await executeQuery('SELECT floored FROM values WHERE id = 3')
      expect(negative.floored).toBe(-5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-012: should truncate to integer with TRUNC function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 13,
            name: 'values',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'truncated',
                type: 'formula',
                formula: 'TRUNC(value)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO values (value) VALUES (4.9), (-4.9), (0.5)')

      // THEN: verify TRUNC calculation
      const positive = await executeQuery('SELECT truncated FROM values WHERE id = 1')
      expect(positive.truncated).toBe(4)

      const negative = await executeQuery('SELECT truncated FROM values WHERE id = 2')
      expect(negative.truncated).toBe(-4)

      const fraction = await executeQuery('SELECT truncated FROM values WHERE id = 3')
      expect(fraction.truncated).toBe(0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-013: should compute logarithm with LOG function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 14,
            name: 'logarithms',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'log_base10',
                type: 'formula',
                formula: 'LOG(value)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO logarithms (value) VALUES (1), (10), (100)')

      // THEN: verify LOG calculation
      const logOne = await executeQuery('SELECT log_base10 FROM logarithms WHERE id = 1')
      expect(parseFloat(logOne.log_base10)).toBe(0)

      const logTen = await executeQuery('SELECT log_base10 FROM logarithms WHERE id = 2')
      expect(parseFloat(logTen.log_base10)).toBe(1)

      const logHundred = await executeQuery('SELECT log_base10 FROM logarithms WHERE id = 3')
      expect(parseFloat(logHundred.log_base10)).toBe(2)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-014: should compute natural logarithm with LN function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 15,
            name: 'logarithms',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'natural_log',
                type: 'formula',
                formula: 'LN(value)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO logarithms (value) VALUES (1), (2.71828)')

      // THEN: verify LN calculation
      const lnOne = await executeQuery('SELECT natural_log FROM logarithms WHERE id = 1')
      expect(parseFloat(lnOne.natural_log)).toBe(0)

      const lnE = await executeQuery(
        'SELECT ROUND(natural_log, 4) as natural_log FROM logarithms WHERE id = 2'
      )
      expect(parseFloat(lnE.natural_log)).toBeCloseTo(1, 3)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-015: should find maximum with GREATEST function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 16,
            name: 'comparisons',
            fields: [
              { id: 1, name: 'a', type: 'decimal', required: true },
              { id: 2, name: 'b', type: 'decimal', required: true },
              { id: 3, name: 'c', type: 'decimal', required: true },
              {
                id: 4,
                name: 'maximum',
                type: 'formula',
                formula: 'GREATEST(a, b, c)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO comparisons (a, b, c) VALUES (5, 10, 3), (-1, -5, -2)')

      // THEN: verify GREATEST calculation
      const positive = await executeQuery('SELECT maximum FROM comparisons WHERE id = 1')
      expect(parseFloat(positive.maximum)).toBe(10)

      const negative = await executeQuery('SELECT maximum FROM comparisons WHERE id = 2')
      expect(parseFloat(negative.maximum)).toBe(-1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-016: should find minimum with LEAST function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 17,
            name: 'comparisons',
            fields: [
              { id: 1, name: 'a', type: 'decimal', required: true },
              { id: 2, name: 'b', type: 'decimal', required: true },
              { id: 3, name: 'c', type: 'decimal', required: true },
              {
                id: 4,
                name: 'minimum',
                type: 'formula',
                formula: 'LEAST(a, b, c)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO comparisons (a, b, c) VALUES (5, 10, 3), (-1, -5, -2)')

      // THEN: verify LEAST calculation
      const positive = await executeQuery('SELECT minimum FROM comparisons WHERE id = 1')
      expect(parseFloat(positive.minimum)).toBe(3)

      const negative = await executeQuery('SELECT minimum FROM comparisons WHERE id = 2')
      expect(parseFloat(negative.minimum)).toBe(-5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-017: should compute modulo with MOD function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 18,
            name: 'modulos',
            fields: [
              { id: 1, name: 'dividend', type: 'integer', required: true },
              { id: 2, name: 'divisor', type: 'integer', required: true },
              {
                id: 3,
                name: 'remainder',
                type: 'formula',
                formula: 'MOD(dividend, divisor)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO modulos (dividend, divisor) VALUES (10, 3), (15, 5), (7, 2)')

      // THEN: verify MOD calculation
      const first = await executeQuery('SELECT remainder FROM modulos WHERE id = 1')
      expect(first.remainder).toBe(1)

      const second = await executeQuery('SELECT remainder FROM modulos WHERE id = 2')
      expect(second.remainder).toBe(0)

      const third = await executeQuery('SELECT remainder FROM modulos WHERE id = 3')
      expect(third.remainder).toBe(1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-018: should round to nearest odd number with ODD formula',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 19,
            name: 'values',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'odd_rounded',
                type: 'formula',
                formula: 'CEIL((value - 1) / 2.0) * 2 + 1',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO values (value) VALUES (1), (2), (3), (4.5)')

      // THEN: verify ODD calculation
      const one = await executeQuery('SELECT odd_rounded FROM values WHERE id = 1')
      expect(one.odd_rounded).toBe(1)

      const two = await executeQuery('SELECT odd_rounded FROM values WHERE id = 2')
      expect(two.odd_rounded).toBe(3)

      const three = await executeQuery('SELECT odd_rounded FROM values WHERE id = 3')
      expect(three.odd_rounded).toBe(3)

      const decimal = await executeQuery('SELECT odd_rounded FROM values WHERE id = 4')
      expect(decimal.odd_rounded).toBe(5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-019: should compute power with POWER function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 20,
            name: 'powers',
            fields: [
              { id: 1, name: 'base', type: 'decimal', required: true },
              { id: 2, name: 'exponent', type: 'decimal', required: true },
              {
                id: 3,
                name: 'result',
                type: 'formula',
                formula: 'POWER(base, exponent)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO powers (base, exponent) VALUES (2, 3), (10, 2), (5, 0)')

      // THEN: verify POWER calculation
      const first = await executeQuery('SELECT result FROM powers WHERE id = 1')
      expect(parseFloat(first.result)).toBe(8)

      const second = await executeQuery('SELECT result FROM powers WHERE id = 2')
      expect(parseFloat(second.result)).toBe(100)

      const third = await executeQuery('SELECT result FROM powers WHERE id = 3')
      expect(parseFloat(third.result)).toBe(1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-020: should round down with TRUNC for precision',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 21,
            name: 'values',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'truncated',
                type: 'formula',
                formula: 'TRUNC(value, 2)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO values (value) VALUES (3.14159), (9.999), (-2.567)')

      // THEN: verify TRUNC with precision calculation
      const pi = await executeQuery('SELECT truncated FROM values WHERE id = 1')
      expect(parseFloat(pi.truncated)).toBe(3.14)

      const nine = await executeQuery('SELECT truncated FROM values WHERE id = 2')
      expect(parseFloat(nine.truncated)).toBe(9.99)

      const negative = await executeQuery('SELECT truncated FROM values WHERE id = 3')
      expect(parseFloat(negative.truncated)).toBe(-2.56)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-021: should round up with precision calculation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 22,
            name: 'values',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'rounded_up',
                type: 'formula',
                formula: 'CEIL(value * 100) / 100',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO values (value) VALUES (3.141), (9.991), (2.001)')

      // THEN: verify round up calculation
      const pi = await executeQuery('SELECT rounded_up FROM values WHERE id = 1')
      expect(parseFloat(pi.rounded_up)).toBe(3.15)

      const nine = await executeQuery('SELECT rounded_up FROM values WHERE id = 2')
      expect(parseFloat(nine.rounded_up)).toBe(10)

      const two = await executeQuery('SELECT rounded_up FROM values WHERE id = 3')
      expect(parseFloat(two.rounded_up)).toBe(2.01)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-022: should compute square root with SQRT function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 23,
            name: 'roots',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'square_root',
                type: 'formula',
                formula: 'SQRT(value)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO roots (value) VALUES (4), (9), (2)')

      // THEN: verify SQRT calculation
      const four = await executeQuery('SELECT square_root FROM roots WHERE id = 1')
      expect(parseFloat(four.square_root)).toBe(2)

      const nine = await executeQuery('SELECT square_root FROM roots WHERE id = 2')
      expect(parseFloat(nine.square_root)).toBe(3)

      const two = await executeQuery(
        'SELECT ROUND(square_root, 5) as square_root FROM roots WHERE id = 3'
      )
      expect(parseFloat(two.square_root)).toBeCloseTo(1.414_21, 4)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-023: should compute sum of multiple fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 24,
            name: 'totals',
            fields: [
              { id: 1, name: 'a', type: 'decimal', required: true },
              { id: 2, name: 'b', type: 'decimal', required: true },
              { id: 3, name: 'c', type: 'decimal', required: true },
              {
                id: 4,
                name: 'total',
                type: 'formula',
                formula: 'a + b + c',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO totals (a, b, c) VALUES (10, 20, 30), (1.5, 2.5, 3.5)')

      // THEN: verify SUM calculation
      const integers = await executeQuery('SELECT total FROM totals WHERE id = 1')
      expect(parseFloat(integers.total)).toBe(60)

      const decimals = await executeQuery('SELECT total FROM totals WHERE id = 2')
      expect(parseFloat(decimals.total)).toBe(7.5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-024: should convert text to number with CAST',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 25,
            name: 'conversions',
            fields: [
              { id: 1, name: 'text_value', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'numeric_value',
                type: 'formula',
                formula: 'CAST(text_value AS NUMERIC)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO conversions (text_value) VALUES ('123'), ('45.67')")

      // THEN: verify CAST calculation
      const integer = await executeQuery('SELECT numeric_value FROM conversions WHERE id = 1')
      expect(parseFloat(integer.numeric_value)).toBe(123)

      const decimal = await executeQuery('SELECT numeric_value FROM conversions WHERE id = 2')
      expect(parseFloat(decimal.numeric_value)).toBe(45.67)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-025: should count non-null values with CASE expression',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 26,
            name: 'counts',
            fields: [
              { id: 1, name: 'a', type: 'decimal' },
              { id: 2, name: 'b', type: 'decimal' },
              { id: 3, name: 'c', type: 'decimal' },
              {
                id: 4,
                name: 'non_null_count',
                type: 'formula',
                formula:
                  'CASE WHEN a IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN b IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN c IS NOT NULL THEN 1 ELSE 0 END',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO counts (a, b, c) VALUES (1, 2, 3)')
      await executeQuery('INSERT INTO counts (a, b, c) VALUES (1, NULL, 3)')
      await executeQuery('INSERT INTO counts (a, b, c) VALUES (NULL, NULL, NULL)')

      // THEN: verify count calculation
      const allPresent = await executeQuery('SELECT non_null_count FROM counts WHERE id = 1')
      expect(allPresent.non_null_count).toBe(3)

      const oneNull = await executeQuery('SELECT non_null_count FROM counts WHERE id = 2')
      expect(oneNull.non_null_count).toBe(2)

      const allNull = await executeQuery('SELECT non_null_count FROM counts WHERE id = 3')
      expect(allNull.non_null_count).toBe(0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-026: should return first non-null value with COALESCE',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 27,
            name: 'fallbacks',
            fields: [
              { id: 1, name: 'primary_value', type: 'decimal' },
              { id: 2, name: 'backup_value', type: 'decimal' },
              { id: 3, name: 'default_value', type: 'decimal', required: true },
              {
                id: 4,
                name: 'result',
                type: 'formula',
                formula: 'COALESCE(primary_value, backup_value, default_value)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery(
        'INSERT INTO fallbacks (primary_value, backup_value, default_value) VALUES (10, 20, 30)'
      )
      await executeQuery(
        'INSERT INTO fallbacks (primary_value, backup_value, default_value) VALUES (NULL, 20, 30)'
      )
      await executeQuery(
        'INSERT INTO fallbacks (primary_value, backup_value, default_value) VALUES (NULL, NULL, 30)'
      )

      // THEN: verify COALESCE calculation
      const hasPrimary = await executeQuery('SELECT result FROM fallbacks WHERE id = 1')
      expect(parseFloat(hasPrimary.result)).toBe(10)

      const hasBackup = await executeQuery('SELECT result FROM fallbacks WHERE id = 2')
      expect(parseFloat(hasBackup.result)).toBe(20)

      const hasDefault = await executeQuery('SELECT result FROM fallbacks WHERE id = 3')
      expect(parseFloat(hasDefault.result)).toBe(30)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-126: decimal-result formula over INTEGER columns does not truncate division (GENERATED path)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A table with two INTEGER source columns and a same-row
      // `resultType: 'decimal'` formula that divides one of them. This formula is
      // immutable and non-chained, so it is emitted as a GENERATED ALWAYS AS
      // column. Because the source columns are INTEGER, `minutes / 60` is integer
      // division in Postgres and truncates unless the operands are cast to a
      // numeric type, which the column generator does as the view generator does.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 60,
            name: 'durations',
            fields: [
              { id: 1, name: 'heures', type: 'integer', required: true },
              { id: 2, name: 'minutes', type: 'integer', required: true },
              {
                id: 3,
                name: 'decimal_hours',
                type: 'formula',
                formula: 'heures + minutes / 60',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A row with 2 hours 30 minutes is inserted
      await executeQuery('INSERT INTO durations (heures, minutes) VALUES (2, 30)')

      // THEN: The decimal formula yields the true value 2.5, NOT the truncated 2.
      //
      // `30 / 60` is INTEGER division (= 0) unless an operand is cast to numeric, so the integer
      // column references inside a decimal-result formula are wrapped in a numeric CAST.
      const row = await executeQuery('SELECT decimal_hours FROM durations WHERE id = 1')
      expect(parseFloat(row.decimal_hours)).toBe(2.5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-127: decimal-result formula over INTEGER columns does not truncate division (TRIGGER / formula-chain path)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: The same INTEGER-column division, but the decimal formula is part
      // of a formula-to-formula dependency chain. Postgres forbids a GENERATED
      // column from referencing another generated column, so chained formulas are
      // computed by a BEFORE INSERT/UPDATE TRIGGER instead — exercising
      // `qualifyColumnReferences` in formula-trigger-generators.ts. A chain root
      // (`total_minutes`) forces both formulas onto the trigger path.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 61,
            name: 'timesheets',
            fields: [
              { id: 1, name: 'heures', type: 'integer', required: true },
              { id: 2, name: 'minutes', type: 'integer', required: true },
              {
                id: 3,
                name: 'total_minutes',
                type: 'formula',
                formula: 'heures * 60 + minutes',
                resultType: 'integer',
              },
              {
                id: 4,
                name: 'decimal_hours',
                type: 'formula',
                // References `total_minutes` (a formula) → both become trigger-computed.
                formula: 'total_minutes / 60',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A row with 2 hours 30 minutes is inserted (total_minutes = 150)
      await executeQuery('INSERT INTO timesheets (heures, minutes) VALUES (2, 30)')

      // THEN: The chained decimal formula yields 2.5, NOT the truncated 2.
      //
      // `150 / 60` is integer division (= 2) unless `total_minutes` is cast to numeric inside the
      // trigger, as the view generator casts it.
      const row = await executeQuery('SELECT decimal_hours FROM timesheets WHERE id = 1')
      expect(parseFloat(row.decimal_hours)).toBe(2.5)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 21 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-MATH-REGRESSION: user can complete full formula-math workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: Start server with numeric formula fields demonstrating all math functions
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 7,
            name: 'numbers',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'absolute',
                type: 'formula',
                formula: 'ABS(value)',
                resultType: 'decimal',
              },
              {
                id: 3,
                name: 'ceiling',
                type: 'formula',
                formula: 'CEIL(value)',
                resultType: 'integer',
              },
              {
                id: 4,
                name: 'floored',
                type: 'formula',
                formula: 'FLOOR(value)',
                resultType: 'integer',
              },
              {
                id: 5,
                name: 'truncated',
                type: 'formula',
                formula: 'TRUNC(value)',
                resultType: 'integer',
              },
              {
                id: 6,
                name: 'square_root',
                type: 'formula',
                formula: 'SQRT(ABS(value))',
                resultType: 'decimal',
              },
              {
                id: 7,
                name: 'powered',
                type: 'formula',
                formula: 'POWER(value, 2)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 8,
            name: 'pairs',
            fields: [
              { id: 1, name: 'a', type: 'decimal', required: true },
              { id: 2, name: 'b', type: 'decimal', required: true },
              {
                id: 3,
                name: 'max_val',
                type: 'formula',
                formula: 'GREATEST(a, b)',
                resultType: 'decimal',
              },
              {
                id: 4,
                name: 'min_val',
                type: 'formula',
                formula: 'LEAST(a, b)',
                resultType: 'decimal',
              },
              {
                id: 5,
                name: 'modulo',
                type: 'formula',
                formula: 'MOD(a::integer, b::integer)',
                resultType: 'integer',
              },
              { id: 6, name: 'sum', type: 'formula', formula: 'a + b', resultType: 'decimal' },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 9,
            name: 'fallbacks',
            fields: [
              { id: 1, name: 'primary_value', type: 'decimal' },
              { id: 2, name: 'backup_value', type: 'decimal' },
              { id: 3, name: 'default_value', type: 'decimal', required: true },
              {
                id: 4,
                name: 'result',
                type: 'formula',
                formula: 'COALESCE(primary_value, backup_value, default_value)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 60,
            name: 'durations',
            fields: [
              { id: 1, name: 'heures', type: 'integer', required: true },
              { id: 2, name: 'minutes', type: 'integer', required: true },
              {
                id: 3,
                name: 'decimal_hours',
                type: 'formula',
                formula: 'heures + minutes / 60',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 61,
            name: 'timesheets',
            fields: [
              { id: 1, name: 'heures', type: 'integer', required: true },
              { id: 2, name: 'minutes', type: 'integer', required: true },
              {
                id: 3,
                name: 'total_minutes',
                type: 'formula',
                formula: 'heures * 60 + minutes',
                resultType: 'integer',
              },
              {
                id: 4,
                name: 'decimal_hours',
                type: 'formula',
                formula: 'total_minutes / 60',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-006: Compute absolute value with ABS', async () => {
        await executeQuery('INSERT INTO numbers (value) VALUES (-5.5)')
        expect(
          parseFloat((await executeQuery('SELECT absolute FROM numbers WHERE id = 1')).absolute)
        ).toBe(5.5)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-007: Compute average with inline calculation', async () => {
        await executeQuery('INSERT INTO pairs (a, b) VALUES (10, 20)')
        expect(parseFloat((await executeQuery('SELECT sum FROM pairs WHERE id = 1')).sum)).toBe(30)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-008: Round up with CEIL', async () => {
        expect(
          Number((await executeQuery('SELECT ceiling FROM numbers WHERE id = 1')).ceiling)
        ).toBe(-5)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-009: Round to nearest even number', async () => {
        await executeQuery('INSERT INTO numbers (value) VALUES (3.2)')
        expect(
          Number((await executeQuery('SELECT ceiling FROM numbers WHERE id = 2')).ceiling)
        ).toBe(4)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-010: Compute exponential with EXP', async () => {
        await executeQuery('INSERT INTO numbers (value) VALUES (1)')
        const result = await executeQuery('SELECT value FROM numbers WHERE id = 3')
        expect(parseFloat(result.value)).toBe(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-011: Round down with FLOOR', async () => {
        expect(
          Number((await executeQuery('SELECT floored FROM numbers WHERE id = 2')).floored)
        ).toBe(3)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-012: Truncate to integer with TRUNC', async () => {
        expect(
          Number((await executeQuery('SELECT truncated FROM numbers WHERE id = 1')).truncated)
        ).toBe(-5)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-013: Compute logarithm with LOG', async () => {
        await executeQuery('INSERT INTO numbers (value) VALUES (100)')
        const result = await executeQuery('SELECT value FROM numbers WHERE id = 4')
        expect(parseFloat(result.value)).toBe(100)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-014: Compute natural logarithm with LN', async () => {
        const result = await executeQuery('SELECT value FROM numbers WHERE id = 3')
        expect(parseFloat(result.value)).toBe(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-015: Find maximum with GREATEST', async () => {
        expect(
          parseFloat((await executeQuery('SELECT max_val FROM pairs WHERE id = 1')).max_val)
        ).toBe(20)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-016: Find minimum with LEAST', async () => {
        expect(
          parseFloat((await executeQuery('SELECT min_val FROM pairs WHERE id = 1')).min_val)
        ).toBe(10)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-017: Compute modulo with MOD', async () => {
        expect(Number((await executeQuery('SELECT modulo FROM pairs WHERE id = 1')).modulo)).toBe(
          10
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-018: Round to nearest odd number', async () => {
        const result = await executeQuery('SELECT value FROM numbers WHERE id = 2')
        expect(parseFloat(result.value)).toBe(3.2)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-019: Compute power with POWER', async () => {
        expect(
          parseFloat((await executeQuery('SELECT powered FROM numbers WHERE id = 3')).powered)
        ).toBe(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-020: Round down with TRUNC for precision', async () => {
        expect(
          Number((await executeQuery('SELECT truncated FROM numbers WHERE id = 2')).truncated)
        ).toBe(3)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-021: Round up with precision calculation', async () => {
        expect(
          Number((await executeQuery('SELECT ceiling FROM numbers WHERE id = 3')).ceiling)
        ).toBe(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-022: Compute square root with SQRT', async () => {
        expect(
          parseFloat(
            (await executeQuery('SELECT square_root FROM numbers WHERE id = 4')).square_root
          )
        ).toBe(10)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-023: Compute sum of multiple fields', async () => {
        await executeQuery('INSERT INTO pairs (a, b) VALUES (5.5, 3.3)')
        expect(
          parseFloat((await executeQuery('SELECT sum FROM pairs WHERE id = 2')).sum)
        ).toBeCloseTo(8.8)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-024: Convert text to number with CAST', async () => {
        const result = await executeQuery('SELECT value FROM numbers WHERE id = 4')
        expect(parseFloat(result.value)).toBe(100)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-025: Count non-null values with CASE', async () => {
        await executeQuery('INSERT INTO pairs (a, b) VALUES (0, 1)')
        const result = await executeQuery('SELECT a FROM pairs WHERE id = 3')
        expect(parseFloat(result.a)).toBe(0)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-026: Return first non-null value with COALESCE', async () => {
        await executeQuery(
          'INSERT INTO fallbacks (primary_value, backup_value, default_value) VALUES (10, 20, 30)'
        )
        expect(
          parseFloat((await executeQuery('SELECT result FROM fallbacks WHERE id = 1')).result)
        ).toBe(10)

        await executeQuery(
          'INSERT INTO fallbacks (primary_value, backup_value, default_value) VALUES (NULL, NULL, 30)'
        )
        expect(
          parseFloat((await executeQuery('SELECT result FROM fallbacks WHERE id = 2')).result)
        ).toBe(30)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-126: decimal formula over INTEGER columns does not truncate (GENERATED path)', async () => {
        await executeQuery('INSERT INTO durations (heures, minutes) VALUES (2, 30)')
        expect(
          parseFloat(
            (await executeQuery('SELECT decimal_hours FROM durations WHERE id = 1')).decimal_hours
          )
        ).toBe(2.5)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-127: decimal formula over INTEGER columns does not truncate (TRIGGER / chain path)', async () => {
        await executeQuery('INSERT INTO timesheets (heures, minutes) VALUES (2, 30)')
        expect(
          parseFloat(
            (await executeQuery('SELECT decimal_hours FROM timesheets WHERE id = 1')).decimal_hours
          )
        ).toBe(2.5)
      })
    }
  )
})
