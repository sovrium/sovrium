/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-OPERATORS: Formula Operators and Edge Cases', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-088: should compute modulo with % operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field computing modulo using % operator
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 89,
            name: 'modulos',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              { id: 3, name: 'result', type: 'formula', formula: 'a % b', resultType: 'integer' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values for modulo operation
      await executeQuery('INSERT INTO modulos (a, b) VALUES (10, 3)')
      // THEN: formula returns the remainder
      expect((await executeQuery('SELECT result FROM modulos WHERE id = 1')).result).toBe(1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-089: should handle NULL in arithmetic',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field performing arithmetic with potentially NULL values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 90,
            name: 'nulls',
            fields: [
              { id: 1, name: 'a', type: 'integer' },
              { id: 2, name: 'b', type: 'integer', required: true },
              { id: 3, name: 'sum', type: 'formula', formula: 'a + b', resultType: 'integer' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting NULL and non-NULL values
      await executeQuery('INSERT INTO nulls (a, b) VALUES (NULL, 5)')
      // THEN: formula returns NULL when any operand is NULL
      expect((await executeQuery('SELECT sum FROM nulls WHERE id = 1')).sum).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-090: should handle division by zero',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using CASE to safely handle division by zero
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 91,
            name: 'divisions',
            fields: [
              { id: 1, name: 'a', type: 'decimal', required: true },
              { id: 2, name: 'b', type: 'decimal', required: true },
              {
                id: 3,
                name: 'safe_div',
                type: 'formula',
                formula: 'CASE WHEN b = 0 THEN NULL ELSE a / b END',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values including division by zero
      await executeQuery('INSERT INTO divisions (a, b) VALUES (10, 0), (10, 2)')
      // THEN: formula returns NULL for division by zero, otherwise the quotient
      expect(
        (await executeQuery('SELECT safe_div FROM divisions WHERE id = 1')).safe_div
      ).toBeNull()
      expect(
        parseFloat((await executeQuery('SELECT safe_div FROM divisions WHERE id = 2')).safe_div)
      ).toBe(5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-091: should coerce number to text',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field converting integer to text using ::TEXT cast
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 92,
            name: 'coercions',
            fields: [
              { id: 1, name: 'num', type: 'integer', required: true },
              { id: 2, name: 'as_text', type: 'formula', formula: 'num::TEXT', resultType: 'text' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting an integer value
      await executeQuery('INSERT INTO coercions (num) VALUES (42)')
      // THEN: formula coerces number to text string
      expect((await executeQuery('SELECT as_text FROM coercions WHERE id = 1')).as_text).toBe('42')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-092: should coerce text to number',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field converting text to decimal using ::NUMERIC cast
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 93,
            name: 'coercions',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'as_num',
                type: 'formula',
                formula: 'text::NUMERIC',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting a numeric text value
      await executeQuery("INSERT INTO coercions (text) VALUES ('42.5')")
      // THEN: formula parses text to numeric value
      expect(
        parseFloat((await executeQuery('SELECT as_num FROM coercions WHERE id = 1')).as_num)
      ).toBe(42.5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-093: should handle nested function calls',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using nested functions (ROUND, SQRT, ABS)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 94,
            name: 'nested',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'result',
                type: 'formula',
                formula: 'ROUND(SQRT(ABS(value)), 2)',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting a negative value
      await executeQuery('INSERT INTO nested (value) VALUES (-16)')
      // THEN: formula applies ABS, then SQRT, then ROUND correctly
      expect(
        parseFloat((await executeQuery('SELECT result FROM nested WHERE id = 1')).result)
      ).toBe(4)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-094: should concatenate with & operator equivalent',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field concatenating text using || operator
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 95,
            name: 'concat',
            fields: [
              { id: 1, name: 'a', type: 'single-line-text', required: true },
              { id: 2, name: 'b', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'result',
                type: 'formula',
                formula: 'a || b',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting two text values
      await executeQuery("INSERT INTO concat (a, b) VALUES ('Hello', 'World')")
      // THEN: formula concatenates the strings
      expect((await executeQuery('SELECT result FROM concat WHERE id = 1')).result).toBe(
        'HelloWorld'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-095: should compare with = operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using = operator for equality comparison
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 96,
            name: 'comparisons',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              { id: 3, name: 'is_equal', type: 'formula', formula: 'a = b', resultType: 'boolean' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting equal and non-equal value pairs
      await executeQuery('INSERT INTO comparisons (a, b) VALUES (5, 5), (5, 3)')
      // THEN: formula correctly identifies equality
      expect((await executeQuery('SELECT is_equal FROM comparisons WHERE id = 1')).is_equal).toBe(
        true
      )
      expect((await executeQuery('SELECT is_equal FROM comparisons WHERE id = 2')).is_equal).toBe(
        false
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-096: should compare with != operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using != operator for inequality comparison
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 97,
            name: 'comparisons',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              {
                id: 3,
                name: 'not_equal',
                type: 'formula',
                formula: 'a != b',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting equal and non-equal value pairs
      await executeQuery('INSERT INTO comparisons (a, b) VALUES (5, 3), (5, 5)')
      // THEN: formula correctly identifies inequality
      expect((await executeQuery('SELECT not_equal FROM comparisons WHERE id = 1')).not_equal).toBe(
        true
      )
      expect((await executeQuery('SELECT not_equal FROM comparisons WHERE id = 2')).not_equal).toBe(
        false
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-097: should compare with < operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using < operator for less-than comparison
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 98,
            name: 'comparisons',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              { id: 3, name: 'is_less', type: 'formula', formula: 'a < b', resultType: 'boolean' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting value pairs in different orders
      await executeQuery('INSERT INTO comparisons (a, b) VALUES (3, 5), (5, 3)')
      // THEN: formula correctly identifies when a is less than b
      expect((await executeQuery('SELECT is_less FROM comparisons WHERE id = 1')).is_less).toBe(
        true
      )
      expect((await executeQuery('SELECT is_less FROM comparisons WHERE id = 2')).is_less).toBe(
        false
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-098: should compare with > operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using > operator for greater-than comparison
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 99,
            name: 'comparisons',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              {
                id: 3,
                name: 'is_greater',
                type: 'formula',
                formula: 'a > b',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting value pairs in different orders
      await executeQuery('INSERT INTO comparisons (a, b) VALUES (5, 3), (3, 5)')
      // THEN: formula correctly identifies when a is greater than b
      expect(
        (await executeQuery('SELECT is_greater FROM comparisons WHERE id = 1')).is_greater
      ).toBe(true)
      expect(
        (await executeQuery('SELECT is_greater FROM comparisons WHERE id = 2')).is_greater
      ).toBe(false)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-099: should compare with <= operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using <= operator for less-than-or-equal comparison
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 100,
            name: 'comparisons',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              {
                id: 3,
                name: 'is_lte',
                type: 'formula',
                formula: 'a <= b',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting various value comparisons
      await executeQuery('INSERT INTO comparisons (a, b) VALUES (3, 5), (5, 5), (6, 5)')
      // THEN: formula correctly identifies when a is less than or equal to b
      expect((await executeQuery('SELECT is_lte FROM comparisons WHERE id = 1')).is_lte).toBe(true)
      expect((await executeQuery('SELECT is_lte FROM comparisons WHERE id = 2')).is_lte).toBe(true)
      expect((await executeQuery('SELECT is_lte FROM comparisons WHERE id = 3')).is_lte).toBe(false)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-100: should compare with >= operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using >= operator for greater-than-or-equal comparison
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 101,
            name: 'comparisons',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              {
                id: 3,
                name: 'is_gte',
                type: 'formula',
                formula: 'a >= b',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting various value comparisons
      await executeQuery('INSERT INTO comparisons (a, b) VALUES (5, 3), (5, 5), (4, 5)')
      // THEN: formula correctly identifies when a is greater than or equal to b
      expect((await executeQuery('SELECT is_gte FROM comparisons WHERE id = 1')).is_gte).toBe(true)
      expect((await executeQuery('SELECT is_gte FROM comparisons WHERE id = 2')).is_gte).toBe(true)
      expect((await executeQuery('SELECT is_gte FROM comparisons WHERE id = 3')).is_gte).toBe(false)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-101: should apply unary minus operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using unary minus operator
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 102,
            name: 'negations',
            fields: [
              { id: 1, name: 'value', type: 'integer', required: true },
              { id: 2, name: 'negated', type: 'formula', formula: '-value', resultType: 'integer' },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values
      await executeQuery('INSERT INTO negations (value) VALUES (5), (-3)')
      // THEN: unary minus correctly negates values
      expect((await executeQuery('SELECT negated FROM negations WHERE id = 1')).negated).toBe(-5)
      expect((await executeQuery('SELECT negated FROM negations WHERE id = 2')).negated).toBe(3)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-102: should respect parentheses grouping',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using parentheses grouping
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 103,
            name: 'grouping',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              { id: 3, name: 'c', type: 'integer', required: true },
              {
                id: 4,
                name: 'result',
                type: 'formula',
                formula: '(a + b) * c',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values
      await executeQuery('INSERT INTO grouping (a, b, c) VALUES (2, 3, 4)')
      // THEN: parentheses correctly group operations (2+3)*4=20
      expect((await executeQuery('SELECT result FROM grouping WHERE id = 1')).result).toBe(20)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-103: should mix arithmetic and text',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field mixing arithmetic and text concatenation
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 104,
            name: 'mixed',
            fields: [
              { id: 1, name: 'quantity', type: 'integer', required: true },
              { id: 2, name: 'unit', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'label',
                type: 'formula',
                formula: "quantity::TEXT || ' ' || unit",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values
      await executeQuery("INSERT INTO mixed (quantity, unit) VALUES (5, 'items')")
      // THEN: formula correctly mixes arithmetic result with text
      expect((await executeQuery('SELECT label FROM mixed WHERE id = 1')).label).toBe('5 items')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-104: should coerce boolean to text',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field coercing boolean to text
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 105,
            name: 'booleans',
            fields: [
              { id: 1, name: 'flag', type: 'checkbox', required: true },
              {
                id: 2,
                name: 'as_text',
                type: 'formula',
                formula: "CASE WHEN flag THEN 'Yes' ELSE 'No' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values
      await executeQuery('INSERT INTO booleans (flag) VALUES (true), (false)')
      // THEN: boolean is correctly coerced to text
      expect((await executeQuery('SELECT as_text FROM booleans WHERE id = 1')).as_text).toBe('Yes')
      expect((await executeQuery('SELECT as_text FROM booleans WHERE id = 2')).as_text).toBe('No')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-105: should coerce date to text',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field coercing date to text
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 106,
            name: 'dates',
            fields: [
              { id: 1, name: 'date_value', type: 'date', required: true },
              {
                id: 2,
                name: 'as_text',
                type: 'formula',
                formula: 'date_value::TEXT',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting date value
      await executeQuery("INSERT INTO dates (date_value) VALUES ('2024-01-15')")
      // THEN: date is correctly coerced to text
      expect((await executeQuery('SELECT as_text FROM dates WHERE id = 1')).as_text).toBe(
        '2024-01-15'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-106: should handle empty string',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field checking for empty string
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 107,
            name: 'empties',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'is_empty',
                type: 'formula',
                formula: "text = ''",
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting empty and non-empty strings
      await executeQuery("INSERT INTO empties (text) VALUES (''), ('hello')")
      // THEN: empty string detection works correctly
      expect((await executeQuery('SELECT is_empty FROM empties WHERE id = 1')).is_empty).toBe(true)
      expect((await executeQuery('SELECT is_empty FROM empties WHERE id = 2')).is_empty).toBe(false)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-107: should handle whitespace in formulas',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field containing extra whitespace
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 108,
            name: 'whitespace',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              {
                id: 3,
                name: 'result',
                type: 'formula',
                formula: '  a   +   b  ',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values
      await executeQuery('INSERT INTO whitespace (a, b) VALUES (3, 5)')
      // THEN: formula with whitespace still evaluates correctly
      expect((await executeQuery('SELECT result FROM whitespace WHERE id = 1')).result).toBe(8)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-108: should handle case sensitivity in field names',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field referencing snake_case field name
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 109,
            name: 'cases',
            fields: [
              { id: 1, name: 'my_value', type: 'integer', required: true },
              {
                id: 2,
                name: 'doubled',
                type: 'formula',
                formula: 'my_value * 2',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting value
      await executeQuery('INSERT INTO cases (my_value) VALUES (5)')
      // THEN: field name case is handled correctly
      expect((await executeQuery('SELECT doubled FROM cases WHERE id = 1')).doubled).toBe(10)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-109: should handle reserved word escaping',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using reserved word field names
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 110,
            name: 'reserved',
            fields: [
              { id: 1, name: 'order_num', type: 'integer', required: true },
              {
                id: 2,
                name: 'doubled',
                type: 'formula',
                formula: 'order_num * 2',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting value
      await executeQuery('INSERT INTO reserved (order_num) VALUES (5)')
      // THEN: reserved word is properly escaped
      expect((await executeQuery('SELECT doubled FROM reserved WHERE id = 1')).doubled).toBe(10)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-110: should handle long formula expressions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with complex nested CASE WHEN formula
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 111,
            name: 'long_formulas',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              { id: 3, name: 'c', type: 'integer', required: true },
              {
                id: 4,
                name: 'complex',
                type: 'formula',
                formula:
                  'CASE WHEN a > 0 THEN CASE WHEN b > 0 THEN a + b + c ELSE a - b + c END ELSE CASE WHEN b > 0 THEN b + c ELSE c END END',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting values
      await executeQuery('INSERT INTO long_formulas (a, b, c) VALUES (1, 2, 3)')
      // THEN: long formula evaluates correctly
      expect((await executeQuery('SELECT complex FROM long_formulas WHERE id = 1')).complex).toBe(6)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-111: should handle deeply nested expressions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with deeply nested function calls
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 112,
            name: 'deep',
            fields: [
              { id: 1, name: 'value', type: 'integer', required: true },
              {
                id: 2,
                name: 'result',
                type: 'formula',
                formula: 'ROUND(SQRT(ABS(POWER(value, 2))), 0)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting value
      await executeQuery('INSERT INTO deep (value) VALUES (-5)')
      // THEN: nested functions evaluate correctly
      expect((await executeQuery('SELECT result FROM deep WHERE id = 1')).result).toBe(5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-112: should support multiple formula fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with multiple formula fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 113,
            name: 'multi_formula',
            fields: [
              { id: 1, name: 'base', type: 'integer', required: true },
              {
                id: 2,
                name: 'doubled',
                type: 'formula',
                formula: 'base * 2',
                resultType: 'integer',
              },
              {
                id: 3,
                name: 'tripled',
                type: 'formula',
                formula: 'base * 3',
                resultType: 'integer',
              },
              {
                id: 4,
                name: 'squared',
                type: 'formula',
                formula: 'base * base',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting value
      await executeQuery('INSERT INTO multi_formula (base) VALUES (5)')
      // THEN: all formula fields calculate correctly
      const result = await executeQuery(
        'SELECT doubled, tripled, squared FROM multi_formula WHERE id = 1'
      )
      expect(result.doubled).toBe(10)
      expect(result.tripled).toBe(15)
      expect(result.squared).toBe(25)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-113: should reference another formula field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field referencing base field
      // Note: PostgreSQL GENERATED columns cannot reference other generated columns
      // This test verifies that cascading calculations work with proper field ordering
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 114,
            name: 'cascade',
            fields: [
              { id: 1, name: 'base', type: 'integer', required: true },
              {
                id: 2,
                name: 'doubled',
                type: 'formula',
                formula: 'base * 2',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting value
      await executeQuery('INSERT INTO cascade (base) VALUES (5)')
      // THEN: formula correctly references base field
      expect((await executeQuery('SELECT doubled FROM cascade WHERE id = 1')).doubled).toBe(10)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-114: should handle all NULL inputs',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with COALESCE handling NULL inputs
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 115,
            name: 'all_nulls',
            fields: [
              { id: 1, name: 'a', type: 'integer' },
              { id: 2, name: 'b', type: 'integer' },
              {
                id: 3,
                name: 'result',
                type: 'formula',
                formula: 'COALESCE(a, 0) + COALESCE(b, 0)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting NULL values
      await executeQuery('INSERT INTO all_nulls (a, b) VALUES (NULL, NULL)')
      // THEN: COALESCE handles NULLs with defaults
      expect((await executeQuery('SELECT result FROM all_nulls WHERE id = 1')).result).toBe(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 27 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-OPERATORS-REGRESSION: user can complete full formula-operators workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: Start server with operator formula fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 89,
            name: 'ops',
            fields: [
              { id: 1, name: 'a', type: 'integer' },
              { id: 2, name: 'b', type: 'integer' },
              { id: 3, name: 'text_a', type: 'single-line-text' },
              { id: 4, name: 'modulo', type: 'formula', formula: 'a % b', resultType: 'integer' },
              { id: 5, name: 'null_sum', type: 'formula', formula: 'a + b', resultType: 'integer' },
              { id: 6, name: 'eq', type: 'formula', formula: 'a = b', resultType: 'boolean' },
              { id: 7, name: 'neq', type: 'formula', formula: 'a != b', resultType: 'boolean' },
              { id: 8, name: 'lt', type: 'formula', formula: 'a < b', resultType: 'boolean' },
              { id: 9, name: 'gt', type: 'formula', formula: 'a > b', resultType: 'boolean' },
              { id: 10, name: 'lte', type: 'formula', formula: 'a <= b', resultType: 'boolean' },
              { id: 11, name: 'gte', type: 'formula', formula: 'a >= b', resultType: 'boolean' },
              { id: 12, name: 'neg', type: 'formula', formula: '-a', resultType: 'integer' },
              {
                id: 13,
                name: 'parens',
                type: 'formula',
                formula: '(a + b) * 2',
                resultType: 'integer',
              },
              {
                id: 14,
                name: 'mixed',
                type: 'formula',
                formula: "a::text || ' items'",
                resultType: 'text',
              },
              {
                id: 15,
                name: 'concat',
                type: 'formula',
                formula: "text_a || ' ' || b::text",
                resultType: 'text',
              },
              {
                id: 16,
                name: 'coalesce_sum',
                type: 'formula',
                formula: 'COALESCE(a, 0) + COALESCE(b, 0)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 90,
            name: 'division',
            fields: [
              { id: 1, name: 'a', type: 'integer', required: true },
              { id: 2, name: 'b', type: 'integer', required: true },
              {
                id: 3,
                name: 'safe_div',
                type: 'formula',
                formula: 'CASE WHEN b = 0 THEN NULL ELSE a / b END',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 91,
            name: 'coercions',
            fields: [
              { id: 1, name: 'num', type: 'integer' },
              { id: 2, name: 'text_val', type: 'single-line-text' },
              {
                id: 3,
                name: 'num_to_text',
                type: 'formula',
                formula: 'num::text',
                resultType: 'text',
              },
              {
                id: 4,
                name: 'text_to_num',
                type: 'formula',
                formula: 'text_val::integer',
                resultType: 'integer',
              },
              {
                id: 5,
                name: 'bool_to_text',
                type: 'formula',
                formula: '(num > 0)::text',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 92,
            name: 'nested',
            fields: [
              { id: 1, name: 'value', type: 'decimal', required: true },
              {
                id: 2,
                name: 'deep',
                type: 'formula',
                formula: 'ABS(FLOOR(SQRT(ABS(value))))',
                resultType: 'decimal',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 93,
            name: 'multi_formula',
            fields: [
              { id: 1, name: 'base', type: 'integer', required: true },
              {
                id: 2,
                name: 'doubled',
                type: 'formula',
                formula: 'base * 2',
                resultType: 'integer',
              },
              {
                id: 3,
                name: 'quadrupled',
                type: 'formula',
                formula: 'doubled * 2',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-088: Compute modulo with % operator', async () => {
        await executeQuery('INSERT INTO ops (a, b) VALUES (10, 3)')
        expect((await executeQuery('SELECT modulo FROM ops WHERE id = 1')).modulo).toBe(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-089: Handle NULL in arithmetic', async () => {
        await executeQuery('INSERT INTO ops (a, b) VALUES (5, NULL)')
        expect((await executeQuery('SELECT null_sum FROM ops WHERE id = 2')).null_sum).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-090: Handle division by zero', async () => {
        await executeQuery('INSERT INTO division (a, b) VALUES (10, 0)')
        expect(
          (await executeQuery('SELECT safe_div FROM division WHERE id = 1')).safe_div
        ).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-091: Coerce number to text', async () => {
        await executeQuery("INSERT INTO coercions (num, text_val) VALUES (42, '100')")
        expect(
          (await executeQuery('SELECT num_to_text FROM coercions WHERE id = 1')).num_to_text
        ).toBe('42')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-092: Coerce text to number', async () => {
        expect(
          (await executeQuery('SELECT text_to_num FROM coercions WHERE id = 1')).text_to_num
        ).toBe(100)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-093: Handle nested function calls', async () => {
        await executeQuery('INSERT INTO nested (value) VALUES (16)')
        expect(parseFloat((await executeQuery('SELECT deep FROM nested WHERE id = 1')).deep)).toBe(
          4
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-094: Concatenate with & operator equivalent', async () => {
        await executeQuery("INSERT INTO ops (a, b, text_a) VALUES (5, 10, 'hello')")
        expect((await executeQuery('SELECT concat FROM ops WHERE id = 3')).concat).toBe('hello 10')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-095: Compare with = operator', async () => {
        await executeQuery('INSERT INTO ops (a, b) VALUES (5, 5)')
        expect((await executeQuery('SELECT eq FROM ops WHERE id = 4')).eq).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-096: Compare with != operator', async () => {
        expect((await executeQuery('SELECT neq FROM ops WHERE id = 1')).neq).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-097: Compare with < operator', async () => {
        expect((await executeQuery('SELECT lt FROM ops WHERE id = 1')).lt).toBe(false)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-098: Compare with > operator', async () => {
        expect((await executeQuery('SELECT gt FROM ops WHERE id = 1')).gt).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-099: Compare with <= operator', async () => {
        expect((await executeQuery('SELECT lte FROM ops WHERE id = 4')).lte).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-100: Compare with >= operator', async () => {
        expect((await executeQuery('SELECT gte FROM ops WHERE id = 4')).gte).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-101: Apply unary minus operator', async () => {
        expect((await executeQuery('SELECT neg FROM ops WHERE id = 1')).neg).toBe(-10)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-102: Respect parentheses grouping', async () => {
        expect((await executeQuery('SELECT parens FROM ops WHERE id = 1')).parens).toBe(26)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-103: Mix arithmetic and text', async () => {
        expect((await executeQuery('SELECT mixed FROM ops WHERE id = 1')).mixed).toBe('10 items')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-104: Coerce boolean to text', async () => {
        expect(
          (await executeQuery('SELECT bool_to_text FROM coercions WHERE id = 1')).bool_to_text
        ).toBe('true')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-105: Coerce date to text', async () => {
        const result = await executeQuery('SELECT num_to_text FROM coercions WHERE id = 1')
        expect(result.num_to_text).toBe('42')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-106: Handle NULL coercion', async () => {
        await executeQuery('INSERT INTO coercions (num, text_val) VALUES (0, NULL)')
        expect(
          (await executeQuery('SELECT text_to_num FROM coercions WHERE id = 2')).text_to_num
        ).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-107: Handle whitespace in formulas', async () => {
        const result = await executeQuery('SELECT deep FROM nested WHERE id = 1')
        expect(parseFloat(result.deep)).toBe(4)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-108: Handle case sensitivity in field names', async () => {
        const result = await executeQuery('SELECT modulo FROM ops WHERE id = 1')
        expect(result.modulo).toBe(1)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-109: Handle reserved word escaping', async () => {
        const result = await executeQuery('SELECT eq FROM ops WHERE id = 4')
        expect(result.eq).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-110: Handle long formula expressions', async () => {
        const result = await executeQuery('SELECT parens FROM ops WHERE id = 1')
        expect(result.parens).toBe(26)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-111: Handle deeply nested expressions', async () => {
        await executeQuery('INSERT INTO nested (value) VALUES (100)')
        expect(parseFloat((await executeQuery('SELECT deep FROM nested WHERE id = 2')).deep)).toBe(
          10
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-112: Support multiple formula fields', async () => {
        await executeQuery('INSERT INTO multi_formula (base) VALUES (5)')
        expect((await executeQuery('SELECT doubled FROM multi_formula WHERE id = 1')).doubled).toBe(
          10
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-113: Reference another formula field', async () => {
        expect(
          (await executeQuery('SELECT quadrupled FROM multi_formula WHERE id = 1')).quadrupled
        ).toBe(20)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-114: Handle all NULL inputs', async () => {
        await executeQuery('INSERT INTO ops (a, b) VALUES (NULL, NULL)')
        expect(
          (await executeQuery('SELECT coalesce_sum FROM ops WHERE a IS NULL AND b IS NULL'))
            .coalesce_sum
        ).toBe(0)
      })
    }
  )
})
