/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/** The record's fields, read by id through the records API. */
const recordFields = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  table: string,
  id: number
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get(`/api/tables/${table}/records/${id}`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly fields: Readonly<Record<string, unknown>> }
  return body.fields
}

/** Create one record through the records API and return its id. */
const createRecord = async (
  request: {
    post: (
      url: string,
      options: { data: unknown }
    ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  table: string,
  data: Readonly<Record<string, unknown>>
): Promise<number> => {
  const response = await request.post(`/api/tables/${table}/records`, { data })
  expect(response.status()).toBe(201)
  const body = (await response.json()) as { readonly id: number | string }
  return Number(body.id)
}

/**
 * Recipes labelled by spreadsheet-style IF formulas: a three-argument IF, a
 * nested IF, and a two-argument IF whose missing branch is blank. The formula
 * field's own schema example is written this way.
 */
const recipesTable = {
  id: 61,
  name: 'recipes',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'prep_minutes', type: 'integer' as const },
    { id: 3, name: 'servings', type: 'integer' as const },
    {
      id: 4,
      name: 'pace',
      type: 'formula' as const,
      formula: "IF(prep_minutes > 60, 'long', 'quick')",
      resultType: 'text',
    },
    {
      id: 5,
      name: 'size',
      type: 'formula' as const,
      formula: "IF(servings >= 8, 'party', IF(servings >= 4, 'family', 'solo'))",
      resultType: 'text',
    },
    {
      id: 6,
      name: 'warning',
      type: 'formula' as const,
      formula: "if(prep_minutes > 120, 'plan ahead')",
      resultType: 'text',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The recipes recorded, in order; the last one has no preparation time. */
const recipes = [
  { title: 'Paella for ten', prep_minutes: 90, servings: 10 },
  { title: 'Weeknight curry', prep_minutes: 30, servings: 4 },
  { title: 'Slow-roast lamb', prep_minutes: 150, servings: 2 },
  { title: 'Grandma soup', servings: 6 },
] as const

/**
 * The labels every engine must compute for {@link recipes}. A blank condition
 * takes the other branch, and a two-argument IF is blank when its condition is
 * not met.
 */
const expectedLabels = [
  { pace: 'long', size: 'party', warning: null },
  { pace: 'quick', size: 'family', warning: null },
  { pace: 'long', size: 'solo', warning: 'plan ahead' },
  { pace: 'quick', size: 'family', warning: null },
]

/** Record every recipe through the records API and read back its three labels. */
const recordRecipes = async (
  request: Parameters<typeof createRecord>[0] & Parameters<typeof recordFields>[0]
): Promise<readonly Record<string, unknown>[]> => {
  const labels: Record<string, unknown>[] = []
  for (const recipe of recipes) {
    const id = await createRecord(request, 'recipes', recipe)
    const fields = await recordFields(request, 'recipes', id)
    labels.push({
      pace: fields.pace ?? null,
      size: fields.size ?? null,
      warning: fields.warning ?? null,
    })
  }
  return labels
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-LOGICAL: Formula Logical Functions', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-047: should evaluate IF with CASE WHEN expression',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using CASE WHEN expression for grade calculation
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 48,
            name: 'conditions',
            fields: [
              { id: 1, name: 'score', type: 'integer', required: true },
              {
                id: 2,
                name: 'grade',
                type: 'formula',
                formula: "CASE WHEN score >= 90 THEN 'A' WHEN score >= 80 THEN 'B' ELSE 'C' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting score values
      await executeQuery('INSERT INTO conditions (score) VALUES (95), (85), (70)')

      // THEN: formula evaluates to correct grade based on score ranges
      const gradeA = await executeQuery('SELECT grade FROM conditions WHERE id = 1')
      expect(gradeA.grade).toBe('A')

      const gradeB = await executeQuery('SELECT grade FROM conditions WHERE id = 2')
      expect(gradeB.grade).toBe('B')

      const gradeC = await executeQuery('SELECT grade FROM conditions WHERE id = 3')
      expect(gradeC.grade).toBe('C')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-048: should evaluate OR logical operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using OR operator on two boolean fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 49,
            name: 'logic',
            fields: [
              { id: 1, name: 'a', type: 'checkbox', required: true },
              { id: 2, name: 'b', type: 'checkbox', required: true },
              { id: 3, name: 'result', type: 'formula', formula: 'a OR b', resultType: 'boolean' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting all OR truth table combinations
      await executeQuery(
        'INSERT INTO logic (a, b) VALUES (true, true), (true, false), (false, true), (false, false)'
      )

      // THEN: formula evaluates OR operator correctly for all combinations
      expect((await executeQuery('SELECT result FROM logic WHERE id = 1')).result).toBe(true)
      expect((await executeQuery('SELECT result FROM logic WHERE id = 2')).result).toBe(true)
      expect((await executeQuery('SELECT result FROM logic WHERE id = 3')).result).toBe(true)
      expect((await executeQuery('SELECT result FROM logic WHERE id = 4')).result).toBe(false)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-049: should evaluate XOR logical operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field implementing XOR logic using (a OR b) AND NOT (a AND b)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 50,
            name: 'logic',
            fields: [
              { id: 1, name: 'a', type: 'checkbox', required: true },
              { id: 2, name: 'b', type: 'checkbox', required: true },
              {
                id: 3,
                name: 'result',
                type: 'formula',
                formula: '(a OR b) AND NOT (a AND b)',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting all XOR truth table combinations
      await executeQuery(
        'INSERT INTO logic (a, b) VALUES (true, true), (true, false), (false, true), (false, false)'
      )

      // THEN: formula evaluates XOR operator correctly (true only when exactly one is true)
      expect((await executeQuery('SELECT result FROM logic WHERE id = 1')).result).toBe(false)
      expect((await executeQuery('SELECT result FROM logic WHERE id = 2')).result).toBe(true)
      expect((await executeQuery('SELECT result FROM logic WHERE id = 3')).result).toBe(true)
      expect((await executeQuery('SELECT result FROM logic WHERE id = 4')).result).toBe(false)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-050: should evaluate SWITCH with CASE expression',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using CASE expression for status label mapping
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 51,
            name: 'switches',
            fields: [
              { id: 1, name: 'status', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'label',
                type: 'formula',
                formula:
                  "CASE status WHEN 'pending' THEN 'Waiting' WHEN 'active' THEN 'In Progress' WHEN 'done' THEN 'Completed' ELSE 'Unknown' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting various status values
      await executeQuery(
        "INSERT INTO switches (status) VALUES ('pending'), ('active'), ('done'), ('other')"
      )

      // THEN: formula maps each status to correct label
      expect((await executeQuery('SELECT label FROM switches WHERE id = 1')).label).toBe('Waiting')
      expect((await executeQuery('SELECT label FROM switches WHERE id = 2')).label).toBe(
        'In Progress'
      )
      expect((await executeQuery('SELECT label FROM switches WHERE id = 3')).label).toBe(
        'Completed'
      )
      expect((await executeQuery('SELECT label FROM switches WHERE id = 4')).label).toBe('Unknown')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-051: should return TRUE boolean constant',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field returning TRUE constant
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 52,
            name: 'constants',
            fields: [
              { id: 1, name: 'dummy', type: 'integer', required: true },
              {
                id: 2,
                name: 'always_true',
                type: 'formula',
                formula: 'TRUE',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a record
      await executeQuery('INSERT INTO constants (dummy) VALUES (1)')
      // THEN: formula always evaluates to true
      expect(
        (await executeQuery('SELECT always_true FROM constants WHERE id = 1')).always_true
      ).toBe(true)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-052: should return FALSE boolean constant',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field returning FALSE constant
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 53,
            name: 'constants',
            fields: [
              { id: 1, name: 'dummy', type: 'integer', required: true },
              {
                id: 2,
                name: 'always_false',
                type: 'formula',
                formula: 'FALSE',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a record
      await executeQuery('INSERT INTO constants (dummy) VALUES (1)')
      // THEN: formula always evaluates to false
      expect(
        (await executeQuery('SELECT always_false FROM constants WHERE id = 1')).always_false
      ).toBe(false)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-053: should return NULL with BLANK expression',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field returning NULL constant
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 54,
            name: 'nulls',
            fields: [
              { id: 1, name: 'dummy', type: 'integer', required: true },
              { id: 2, name: 'blank_value', type: 'formula', formula: 'NULL', resultType: 'text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting a record
      await executeQuery('INSERT INTO nulls (dummy) VALUES (1)')
      // THEN: formula evaluates to NULL
      expect(
        (await executeQuery('SELECT blank_value FROM nulls WHERE id = 1')).blank_value
      ).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-054: should handle error with custom expression',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using CASE to handle negative values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 55,
            name: 'errors',
            fields: [
              { id: 1, name: 'value', type: 'integer', required: true },
              {
                id: 2,
                name: 'checked',
                type: 'formula',
                formula: 'CASE WHEN value < 0 THEN NULL ELSE value END',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting positive and negative values
      await executeQuery('INSERT INTO errors (value) VALUES (10), (-5)')
      // THEN: formula returns value if positive, NULL if negative
      expect((await executeQuery('SELECT checked FROM errors WHERE id = 1')).checked).toBe(10)
      expect((await executeQuery('SELECT checked FROM errors WHERE id = 2')).checked).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-055: should detect errors with guarded expression',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field checking if divisor equals zero
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 56,
            name: 'error_checks',
            fields: [
              { id: 1, name: 'divisor', type: 'integer', required: true },
              {
                id: 2,
                name: 'is_error',
                type: 'formula',
                formula: 'divisor = 0',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting zero and non-zero divisor values
      await executeQuery('INSERT INTO error_checks (divisor) VALUES (5), (0)')
      // THEN: formula detects division-by-zero error condition
      expect((await executeQuery('SELECT is_error FROM error_checks WHERE id = 1')).is_error).toBe(
        false
      )
      expect((await executeQuery('SELECT is_error FROM error_checks WHERE id = 2')).is_error).toBe(
        true
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-056: should check for blank with IS NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using IS NULL to check for blank values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 57,
            name: 'blank_checks',
            fields: [
              { id: 1, name: 'value', type: 'single-line-text' },
              {
                id: 2,
                name: 'is_blank',
                type: 'formula',
                formula: 'value IS NULL',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting text and NULL values
      await executeQuery("INSERT INTO blank_checks (value) VALUES ('hello'), (NULL)")
      // THEN: formula correctly identifies NULL values
      expect((await executeQuery('SELECT is_blank FROM blank_checks WHERE id = 1')).is_blank).toBe(
        false
      )
      expect((await executeQuery('SELECT is_blank FROM blank_checks WHERE id = 2')).is_blank).toBe(
        true
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-057: should use COALESCE for default values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with formula field using COALESCE to provide default value for NULL
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 58,
            name: 'defaults',
            fields: [
              { id: 1, name: 'value', type: 'single-line-text' },
              {
                id: 2,
                name: 'with_default',
                type: 'formula',
                formula: "COALESCE(value, 'N/A')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting text and NULL values
      await executeQuery("INSERT INTO defaults (value) VALUES ('hello'), (NULL)")
      // THEN: formula returns original value or default 'N/A' if NULL
      expect(
        (await executeQuery('SELECT with_default FROM defaults WHERE id = 1')).with_default
      ).toBe('hello')
      expect(
        (await executeQuery('SELECT with_default FROM defaults WHERE id = 2')).with_default
      ).toBe('N/A')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-209: should compute spreadsheet-style IF formulas on PostgreSQL, nested and two-argument forms included',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a recipes table whose labels are IF formulas, on PostgreSQL,
      // which has no IF function of its own
      await startServerWithSchema(
        { name: 'recipe-box-app', tables: [recipesTable] },
        { databaseEngine: 'postgres' }
      )

      // WHEN: recipes are recorded through the records API
      const labels = await recordRecipes(request)

      // THEN: each label is the branch its condition selects, as on SQLite
      expect(labels).toEqual(expectedLabels)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-210: should compute the same IF formulas on SQLite as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same recipes table on SQLite, booted spawned so this
      // in-process worker keeps its PostgreSQL engine
      await startServerWithSchema(
        { name: 'recipe-box-app', tables: [recipesTable] },
        { databaseEngine: 'sqlite', mode: 'spawn' }
      )

      // WHEN: the same recipes are recorded
      const labels = await recordRecipes(request)

      // THEN: SQLite computes the same labels
      expect(labels).toEqual(expectedLabels)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 11 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-LOGICAL-REGRESSION: user can complete full formula-logical workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // Setup: Start server with logical formula fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 48,
            name: 'conditions',
            fields: [
              { id: 1, name: 'score', type: 'integer', required: true },
              {
                id: 2,
                name: 'grade',
                type: 'formula',
                formula: "CASE WHEN score >= 90 THEN 'A' WHEN score >= 80 THEN 'B' ELSE 'C' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 49,
            name: 'logic',
            fields: [
              { id: 1, name: 'a', type: 'checkbox', required: true },
              { id: 2, name: 'b', type: 'checkbox', required: true },
              {
                id: 3,
                name: 'or_result',
                type: 'formula',
                formula: 'a OR b',
                resultType: 'boolean',
              },
              {
                id: 4,
                name: 'xor_result',
                type: 'formula',
                formula: '(a OR b) AND NOT (a AND b)',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 51,
            name: 'switches',
            fields: [
              { id: 1, name: 'status', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'label',
                type: 'formula',
                formula:
                  "CASE status WHEN 'pending' THEN 'Waiting' WHEN 'active' THEN 'In Progress' ELSE 'Unknown' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 52,
            name: 'constants',
            fields: [
              { id: 1, name: 'dummy', type: 'integer', required: true },
              {
                id: 2,
                name: 'always_true',
                type: 'formula',
                formula: 'TRUE',
                resultType: 'boolean',
              },
              {
                id: 3,
                name: 'always_false',
                type: 'formula',
                formula: 'FALSE',
                resultType: 'boolean',
              },
              { id: 4, name: 'blank_value', type: 'formula', formula: 'NULL', resultType: 'text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 55,
            name: 'errors',
            fields: [
              { id: 1, name: 'value', type: 'integer', required: true },
              {
                id: 2,
                name: 'checked',
                type: 'formula',
                formula: 'CASE WHEN value < 0 THEN NULL ELSE value END',
                resultType: 'integer',
              },
              {
                id: 3,
                name: 'is_error',
                type: 'formula',
                formula: 'value = 0',
                resultType: 'boolean',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 57,
            name: 'blank_checks',
            fields: [
              { id: 1, name: 'value', type: 'single-line-text' },
              {
                id: 2,
                name: 'is_blank',
                type: 'formula',
                formula: 'value IS NULL',
                resultType: 'boolean',
              },
              {
                id: 3,
                name: 'with_default',
                type: 'formula',
                formula: "COALESCE(value, 'N/A')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-047: Evaluate IF with CASE WHEN', async () => {
        await executeQuery('INSERT INTO conditions (score) VALUES (95), (85), (70)')
        expect((await executeQuery('SELECT grade FROM conditions WHERE id = 1')).grade).toBe('A')
        expect((await executeQuery('SELECT grade FROM conditions WHERE id = 3')).grade).toBe('C')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-048: Evaluate OR logical operator', async () => {
        await executeQuery('INSERT INTO logic (a, b) VALUES (true, false), (false, false)')
        expect((await executeQuery('SELECT or_result FROM logic WHERE id = 1')).or_result).toBe(
          true
        )
        expect((await executeQuery('SELECT or_result FROM logic WHERE id = 2')).or_result).toBe(
          false
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-049: Evaluate XOR logical operator', async () => {
        expect((await executeQuery('SELECT xor_result FROM logic WHERE id = 1')).xor_result).toBe(
          true
        )
        expect((await executeQuery('SELECT xor_result FROM logic WHERE id = 2')).xor_result).toBe(
          false
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-050: Evaluate SWITCH with CASE', async () => {
        await executeQuery(
          "INSERT INTO switches (status) VALUES ('pending'), ('active'), ('other')"
        )
        expect((await executeQuery('SELECT label FROM switches WHERE id = 1')).label).toBe(
          'Waiting'
        )
        expect((await executeQuery('SELECT label FROM switches WHERE id = 3')).label).toBe(
          'Unknown'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-051: Return TRUE boolean constant', async () => {
        await executeQuery('INSERT INTO constants (dummy) VALUES (1)')
        expect(
          (await executeQuery('SELECT always_true FROM constants WHERE id = 1')).always_true
        ).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-052: Return FALSE boolean constant', async () => {
        expect(
          (await executeQuery('SELECT always_false FROM constants WHERE id = 1')).always_false
        ).toBe(false)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-053: Return NULL with BLANK expression', async () => {
        expect(
          (await executeQuery('SELECT blank_value FROM constants WHERE id = 1')).blank_value
        ).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-054: Handle error with custom expression', async () => {
        await executeQuery('INSERT INTO errors (value) VALUES (10), (-5)')
        expect((await executeQuery('SELECT checked FROM errors WHERE id = 1')).checked).toBe(10)
        expect((await executeQuery('SELECT checked FROM errors WHERE id = 2')).checked).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-055: Detect errors with guarded expression', async () => {
        await executeQuery('INSERT INTO errors (value) VALUES (0)')
        expect((await executeQuery('SELECT is_error FROM errors WHERE id = 3')).is_error).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-056: Check for blank with IS NULL', async () => {
        await executeQuery("INSERT INTO blank_checks (value) VALUES ('hello'), (NULL)")
        expect(
          (await executeQuery('SELECT is_blank FROM blank_checks WHERE id = 1')).is_blank
        ).toBe(false)
        expect(
          (await executeQuery('SELECT is_blank FROM blank_checks WHERE id = 2')).is_blank
        ).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-057: Use COALESCE for default values', async () => {
        expect(
          (await executeQuery('SELECT with_default FROM blank_checks WHERE id = 1')).with_default
        ).toBe('hello')
        expect(
          (await executeQuery('SELECT with_default FROM blank_checks WHERE id = 2')).with_default
        ).toBe('N/A')
      })

      // A different app is a reboot: the IF-labelled recipes, on a fresh PostgreSQL database.
      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-209: Compute IF formulas on PostgreSQL', async () => {
        await startServerWithSchema(
          { name: 'recipe-box-app', tables: [recipesTable] },
          { databaseEngine: 'postgres', freshDatabase: true }
        )
        expect(await recordRecipes(request)).toEqual(expectedLabels)
      })

      // A different engine is a reboot: SQLite, spawned, so this worker keeps PostgreSQL.
      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-210: Compute IF formulas on SQLite', async () => {
        await startServerWithSchema(
          { name: 'recipe-box-app', tables: [recipesTable] },
          { databaseEngine: 'sqlite', mode: 'spawn' }
        )
        expect(await recordRecipes(request)).toEqual(expectedLabels)
      })
    }
  )
})
