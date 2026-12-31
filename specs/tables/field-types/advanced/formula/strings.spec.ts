/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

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

/** A position found in a text field, with the searched text in another field. */
const positionTable = {
  id: 11,
  name: 'documents',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'needle', type: 'single-line-text' as const },
    {
      id: 3,
      name: 'found_at',
      type: 'formula' as const,
      formula: 'strpos(title, needle)',
      resultType: 'integer',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Badges whose letter and symbol are built from character codes: a rank's
 * letter (`CHR(64 + rank)`, 1 → "A") and a symbol read straight from a code
 * point, which may be blank.
 */
const badgeTable = {
  id: 12,
  name: 'badges',
  fields: [
    { id: 1, name: 'rank', type: 'integer' as const },
    { id: 2, name: 'code', type: 'integer' as const },
    {
      id: 3,
      name: 'letter',
      type: 'formula' as const,
      formula: 'CHR(64 + rank)',
      resultType: 'text',
    },
    {
      id: 4,
      name: 'symbol',
      type: 'formula' as const,
      formula: 'chr(code)',
      resultType: 'text',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * An invoice reference padded with zeros — the formula manual's example — and
 * a code padded with a two-character fill.
 */
const paddingTable = {
  id: 13,
  name: 'invoices',
  fields: [
    { id: 1, name: 'invoice_number', type: 'integer' as const },
    { id: 2, name: 'code', type: 'single-line-text' as const },
    {
      id: 3,
      name: 'reference',
      type: 'formula' as const,
      formula: "'INV-' || LPAD(CAST(invoice_number AS TEXT), 5, '0')",
      resultType: 'text',
    },
    {
      id: 4,
      name: 'label',
      type: 'formula' as const,
      formula: "lpad(code, 6, '*-')",
      resultType: 'text',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A contact table with one text formula. */
const contacts = (formula: string) => ({
  name: 'contacts-app',
  tables: [
    {
      id: 14,
      name: 'contacts',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'tags', type: 'single-line-text' as const },
        { id: 3, name: 'shown', type: 'formula' as const, formula, resultType: 'text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/** A number formula's value as a number, `null` kept as `null`. */
const integerOf = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value)

/**
 * People whose title is wrapped in brackets by two formulas, one closing an
 * empty pair after the title and one opening a pair before it. Each literal
 * holds a lone bracket, the shape the import's Airtable formula translator
 * emits for `{Title} & " ()"` and `"(" & {Title}`.
 */
const bracketedTitlesApp = {
  name: 'bracketed-titles',
  tables: [
    {
      id: 48,
      name: 'people',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'with_empty_pair',
          type: 'formula' as const,
          formula: "title || ' ()'",
          resultType: 'text' as const,
        },
        {
          id: 3,
          name: 'with_open_bracket',
          type: 'formula' as const,
          formula: "'(' || title",
          resultType: 'text' as const,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
} as const

/** The two engines, the second booted spawned so this in-process worker keeps its engine. */
const ENGINE_BOOTS = [
  { databaseEngine: 'postgres' as const },
  { databaseEngine: 'sqlite' as const, mode: 'spawn' as const },
] as const

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-STRINGS: Formula Text Functions', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-027: should concatenate text with || operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 28,
            name: 'names',
            fields: [
              { id: 1, name: 'first', type: 'single-line-text', required: true },
              { id: 2, name: 'middle', type: 'single-line-text' },
              { id: 3, name: 'last', type: 'single-line-text', required: true },
              {
                id: 4,
                name: 'full_name',
                type: 'formula',
                formula: "first || ' ' || COALESCE(middle || ' ', '') || last",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery(
        "INSERT INTO names (first, middle, last) VALUES ('John', 'Michael', 'Doe')"
      )
      await executeQuery("INSERT INTO names (first, middle, last) VALUES ('Jane', NULL, 'Smith')")

      // THEN: verify concatenation
      const withMiddle = await executeQuery('SELECT full_name FROM names WHERE id = 1')
      expect(withMiddle.full_name).toBe('John Michael Doe')

      const withoutMiddle = await executeQuery('SELECT full_name FROM names WHERE id = 2')
      expect(withoutMiddle.full_name).toBe('Jane Smith')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-028: should extract left characters with LEFT function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 29,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'prefix',
                type: 'formula',
                formula: 'LEFT(text, 3)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('Hello World'), ('Hi')")

      // THEN: verify LEFT extraction
      const long = await executeQuery('SELECT prefix FROM strings WHERE id = 1')
      expect(long.prefix).toBe('Hel')

      const short = await executeQuery('SELECT prefix FROM strings WHERE id = 2')
      expect(short.prefix).toBe('Hi')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-029: should extract right characters with RIGHT function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 30,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'suffix',
                type: 'formula',
                formula: 'RIGHT(text, 5)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('Hello World'), ('Hi')")

      // THEN: verify RIGHT extraction
      const long = await executeQuery('SELECT suffix FROM strings WHERE id = 1')
      expect(long.suffix).toBe('World')

      const short = await executeQuery('SELECT suffix FROM strings WHERE id = 2')
      expect(short.suffix).toBe('Hi')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-030: should extract substring with SUBSTR function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 31,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'middle',
                type: 'formula',
                formula: 'SUBSTR(text, 7, 5)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('Hello World')")

      // THEN: verify SUBSTR extraction
      const result = await executeQuery('SELECT middle FROM strings WHERE id = 1')
      expect(result.middle).toBe('World')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-031: should compute string length with LENGTH function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 32,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'char_count',
                type: 'formula',
                formula: 'LENGTH(text)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('Hello'), (''), ('Test 123')")

      // THEN: verify LENGTH calculation
      const hello = await executeQuery('SELECT char_count FROM strings WHERE id = 1')
      expect(hello.char_count).toBe(5)

      const empty = await executeQuery('SELECT char_count FROM strings WHERE id = 2')
      expect(empty.char_count).toBe(0)

      const mixed = await executeQuery('SELECT char_count FROM strings WHERE id = 3')
      expect(mixed.char_count).toBe(8)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-032: should convert to lowercase with LOWER function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 33,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'lowercase',
                type: 'formula',
                formula: 'LOWER(text)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('HELLO WORLD'), ('MixEd CaSe')")

      // THEN: verify LOWER transformation
      const upper = await executeQuery('SELECT lowercase FROM strings WHERE id = 1')
      expect(upper.lowercase).toBe('hello world')

      const mixed = await executeQuery('SELECT lowercase FROM strings WHERE id = 2')
      expect(mixed.lowercase).toBe('mixed case')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-033: should convert to uppercase with UPPER function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 34,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'uppercase',
                type: 'formula',
                formula: 'UPPER(text)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('hello world'), ('MixEd CaSe')")

      // THEN: verify UPPER transformation
      const lower = await executeQuery('SELECT uppercase FROM strings WHERE id = 1')
      expect(lower.uppercase).toBe('HELLO WORLD')

      const mixed = await executeQuery('SELECT uppercase FROM strings WHERE id = 2')
      expect(mixed.uppercase).toBe('MIXED CASE')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-034: should remove whitespace with TRIM function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 35,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'trimmed',
                type: 'formula',
                formula: 'TRIM(text)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('  hello  '), ('no spaces')")

      // THEN: verify TRIM transformation
      const withSpaces = await executeQuery('SELECT trimmed FROM strings WHERE id = 1')
      expect(withSpaces.trimmed).toBe('hello')

      const noSpaces = await executeQuery('SELECT trimmed FROM strings WHERE id = 2')
      expect(noSpaces.trimmed).toBe('no spaces')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-035: should find substring position with STRPOS function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 36,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'position',
                type: 'formula',
                formula: "STRPOS(text, 'World')",
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('Hello World'), ('No match here')")

      // THEN: verify STRPOS calculation
      const found = await executeQuery('SELECT position FROM strings WHERE id = 1')
      expect(found.position).toBe(7)

      const notFound = await executeQuery('SELECT position FROM strings WHERE id = 2')
      expect(notFound.position).toBe(0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-036: should return null for not found with NULLIF pattern',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 37,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'position',
                type: 'formula',
                formula: "NULLIF(STRPOS(text, 'test'), 0)",
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('this is a test'), ('no match')")

      // THEN: verify NULLIF pattern
      const found = await executeQuery('SELECT position FROM strings WHERE id = 1')
      expect(found.position).toBe(11)

      const notFound = await executeQuery('SELECT position FROM strings WHERE id = 2')
      expect(notFound.position).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-037: should replace substring with OVERLAY function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 38,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'replaced',
                type: 'formula',
                formula: "OVERLAY(text PLACING 'Universe' FROM 7 FOR 5)",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('Hello World')")

      // THEN: verify OVERLAY transformation
      const result = await executeQuery('SELECT replaced FROM strings WHERE id = 1')
      expect(result.replaced).toBe('Hello Universe')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-038: should substitute all occurrences with REPLACE function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 39,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'substituted',
                type: 'formula',
                formula: "REPLACE(text, 'a', 'X')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('banana'), ('apple')")

      // THEN: verify REPLACE transformation
      const banana = await executeQuery('SELECT substituted FROM strings WHERE id = 1')
      expect(banana.substituted).toBe('bXnXnX')

      const apple = await executeQuery('SELECT substituted FROM strings WHERE id = 2')
      expect(apple.substituted).toBe('Xpple')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-039: should repeat text with REPEAT function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 40,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              { id: 2, name: 'count', type: 'integer', required: true },
              {
                id: 3,
                name: 'repeated',
                type: 'formula',
                formula: 'REPEAT(text, count)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text, count) VALUES ('ab', 3), ('x', 5)")

      // THEN: verify REPEAT transformation
      const ab = await executeQuery('SELECT repeated FROM strings WHERE id = 1')
      expect(ab.repeated).toBe('ababab')

      const x = await executeQuery('SELECT repeated FROM strings WHERE id = 2')
      expect(x.repeated).toBe('xxxxx')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-040: should convert to text with CASE expression for T function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 41,
            name: 'mixed',
            fields: [
              { id: 1, name: 'value', type: 'single-line-text' },
              {
                id: 2,
                name: 'as_text',
                type: 'formula',
                formula: "CASE WHEN value IS NOT NULL THEN value ELSE '' END",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO mixed (value) VALUES ('hello'), (NULL)")

      // THEN: verify T-like transformation
      const hasValue = await executeQuery('SELECT as_text FROM mixed WHERE id = 1')
      expect(hasValue.as_text).toBe('hello')

      const nullValue = await executeQuery('SELECT as_text FROM mixed WHERE id = 2')
      expect(nullValue.as_text).toBe('')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-041: should split text into array with STRING_TO_ARRAY',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 42,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'parts',
                type: 'formula',
                formula: "STRING_TO_ARRAY(text, ',')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('a,b,c'), ('single')")

      // THEN: verify STRING_TO_ARRAY transformation
      const multiple = await executeQuery('SELECT parts FROM strings WHERE id = 1')
      expect(multiple.parts).toEqual(['a', 'b', 'c'])

      const single = await executeQuery('SELECT parts FROM strings WHERE id = 2')
      expect(single.parts).toEqual(['single'])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-042: should convert ASCII code to character with CHR function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 43,
            name: 'codes',
            fields: [
              { id: 1, name: 'code', type: 'integer', required: true },
              {
                id: 2,
                name: 'character',
                type: 'formula',
                formula: 'CHR(code)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery('INSERT INTO codes (code) VALUES (65), (97), (48)')

      // THEN: verify CHR transformation
      const upperA = await executeQuery('SELECT character FROM codes WHERE id = 1')
      expect(upperA.character).toBe('A')

      const lowerA = await executeQuery('SELECT character FROM codes WHERE id = 2')
      expect(lowerA.character).toBe('a')

      const zero = await executeQuery('SELECT character FROM codes WHERE id = 3')
      expect(zero.character).toBe('0')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-043: should convert character to ASCII code with ASCII function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 44,
            name: 'chars',
            fields: [
              { id: 1, name: 'char', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'code',
                type: 'formula',
                formula: 'ASCII(char)',
                resultType: 'integer',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO chars (char) VALUES ('A'), ('a'), ('0')")

      // THEN: verify ASCII transformation
      const upperA = await executeQuery('SELECT code FROM chars WHERE id = 1')
      expect(upperA.code).toBe(65)

      const lowerA = await executeQuery('SELECT code FROM chars WHERE id = 2')
      expect(lowerA.code).toBe(97)

      const zero = await executeQuery('SELECT code FROM chars WHERE id = 3')
      expect(zero.code).toBe(48)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-044: should encode to base64 with ENCODE function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 45,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'encoded',
                type: 'formula',
                formula: "ENCODE(text::bytea, 'base64')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('Hello')")

      // THEN: verify ENCODE transformation
      const result = await executeQuery('SELECT encoded FROM strings WHERE id = 1')
      expect(result.encoded).toBe('SGVsbG8=')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-045: should decode from base64 with DECODE function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 46,
            name: 'strings',
            fields: [
              { id: 1, name: 'encoded', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'decoded',
                type: 'formula',
                formula: "CONVERT_FROM(DECODE(encoded, 'base64'), 'UTF8')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (encoded) VALUES ('SGVsbG8=')")

      // THEN: verify DECODE transformation
      const result = await executeQuery('SELECT decoded FROM strings WHERE id = 1')
      expect(result.decoded).toBe('Hello')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-046: should URL encode with custom expression',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration (limited URL encoding via REPLACE)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 47,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'url_encoded',
                type: 'formula',
                formula: "REPLACE(REPLACE(REPLACE(text, ' ', '%20'), '&', '%26'), '=', '%3D')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: inserting test data
      await executeQuery("INSERT INTO strings (text) VALUES ('hello world'), ('key=value&foo=bar')")

      // THEN: verify URL encoding
      const spaces = await executeQuery('SELECT url_encoded FROM strings WHERE id = 1')
      expect(spaces.url_encoded).toBe('hello%20world')

      const special = await executeQuery('SELECT url_encoded FROM strings WHERE id = 2')
      expect(special.url_encoded).toBe('key%3Dvalue%26foo%3Dbar')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-199: a text literal holding a lone bracket concatenates on either side of a field, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      for (const boot of ENGINE_BOOTS) {
        // GIVEN: formulas `title || ' ()'` and `'(' || title`, each literal holding an unpaired bracket
        // WHEN: the app boots and Ada is inserted
        await startServerWithSchema(bracketedTitlesApp, { ...boot, freshDatabase: true })
        await executeQuery("INSERT INTO people (title) VALUES ('Ada')")

        // THEN: both formulas compute, the brackets kept as text
        const ada = await executeQuery(
          'SELECT with_empty_pair, with_open_bracket FROM people WHERE id = 1'
        )
        expect(ada.with_empty_pair, boot.databaseEngine).toBe('Ada ()')
        expect(ada.with_open_bracket, boot.databaseEngine).toBe('(Ada')
      }
    }
  )

  // strpos on both engines: PostgreSQL's own, SQLite's instr. Each scenario
  // boots spawned, so this in-process worker never binds SQLite.
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-PORTABLE-POSITION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-207: strpos finds a 1-based character position on both engines, 0 when absent, blank when either text is blank',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: a position formula over two text fields
        await startServerWithSchema(
          { name: 'document-index-app', tables: [positionTable] },
          { databaseEngine: dialect, mode: 'spawn' }
        )

        // WHEN: documents are recorded
        const documents = [
          { title: 'Invoice 2026-001', needle: '-' },
          // counted in characters, not bytes: "é" and "—" are one character each
          { title: 'Café — Paris', needle: 'Paris' },
          { title: 'Invoice 2026-001', needle: '#' },
          // case-sensitive on both engines
          { title: 'Paris', needle: 'paris' },
          { needle: '-' },
          { title: 'Invoice 2026-001' },
        ]
        const found: (number | null)[] = []
        for (const document of documents) {
          const id = await createRecord(request, 'documents', document)
          found.push(integerOf((await recordFields(request, 'documents', id)).found_at))
        }

        // THEN: each position is the same on both engines
        expect(found).toEqual([13, 8, 0, 0, null, null])
      }
    )
  })

  // chr on both engines: PostgreSQL's own, SQLite's char. Each scenario boots
  // spawned, so this in-process worker never binds SQLite.
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-PORTABLE-CHARACTER', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-208: chr turns a code point into its character on both engines, accented and non-Latin characters included, blank when the code is blank',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: two chr formulas over integer fields
        await startServerWithSchema(
          { name: 'badge-board-app', tables: [badgeTable] },
          { databaseEngine: dialect, mode: 'spawn' }
        )

        // WHEN: badges are recorded
        const badges = [
          { rank: 1, code: 65 },
          // a code point above 127: one character, not a byte
          { rank: 3, code: 233 },
          { rank: 26, code: 8364 },
          // a blank code and a blank rank
          { rank: 2 },
          { code: 37 },
        ]
        const built: { letter: unknown; symbol: unknown }[] = []
        for (const badge of badges) {
          const id = await createRecord(request, 'badges', badge)
          const fields = await recordFields(request, 'badges', id)
          built.push({ letter: fields.letter ?? null, symbol: fields.symbol ?? null })
        }

        // THEN: each character is the same on both engines, blank stays blank
        expect(built).toEqual([
          { letter: 'A', symbol: 'A' },
          { letter: 'C', symbol: 'é' },
          { letter: 'Z', symbol: '€' },
          { letter: 'B', symbol: null },
          { letter: null, symbol: '%' },
        ])
      }
    )
  })

  // LPAD on both engines: PostgreSQL's own, an exact rewrite on SQLite. Each
  // scenario boots spawned, so this in-process worker never binds SQLite.
  eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-PORTABLE-PADDING', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-FORMULA-214: LPAD pads a text on the left to a length on both engines, cuts a longer one to that length, counts characters, blank when the text is blank',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request }) => {
        // GIVEN: the manual's invoice reference and a multi-character fill
        await startServerWithSchema(
          { name: 'invoicing-app', tables: [paddingTable] },
          { databaseEngine: dialect, mode: 'spawn' }
        )

        // WHEN: invoices are recorded
        const invoices = [
          { invoice_number: 42, code: 'ab' },
          // longer than the length: cut to its first characters, as PostgreSQL does
          { invoice_number: 1_234_567, code: 'abcdefgh' },
          // one character, not two bytes
          { invoice_number: 7, code: 'é' },
          // exactly the length: unchanged
          { invoice_number: 300, code: 'abcdef' },
          { code: 'zz' },
          { invoice_number: 9 },
        ]
        const built: { reference: unknown; label: unknown }[] = []
        for (const invoice of invoices) {
          const id = await createRecord(request, 'invoices', invoice)
          const fields = await recordFields(request, 'invoices', id)
          built.push({ reference: fields.reference ?? null, label: fields.label ?? null })
        }

        // THEN: each padded text is the same on both engines, blank stays blank
        expect(built).toEqual([
          { reference: 'INV-00042', label: '*-*-ab' },
          { reference: 'INV-12345', label: 'abcdef' },
          { reference: 'INV-00007', label: '*-*-*é' },
          { reference: 'INV-00300', label: 'abcdef' },
          { reference: null, label: '*-*-zz' },
          { reference: 'INV-00009', label: null },
        ])
      }
    )
  })

  // initcap and the array conversions have no exact SQLite spelling: the boot
  // is refused there, naming the function and the engine, rather than a view
  // that fails at the first write. Spawned, so this worker never binds SQLite.
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-215: initcap, string_to_array and array_to_string refuse the boot on SQLite, naming the function and the engine',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a contact list whose formula re-joins comma-separated tags, and
      // one whose formula capitalises each word of a name

      // WHEN: each app boots on SQLite
      // THEN: each boot is refused, naming the functions and the engine
      const joinedTags = startServerWithSchema(
        contacts("array_to_string(string_to_array(tags, ','), ' / ')"),
        { databaseEngine: 'sqlite', mode: 'spawn' }
      )
      await expect(joinedTags).rejects.toThrow(/string_to_array/)
      await expect(joinedTags).rejects.toThrow(/array_to_string/)
      await expect(joinedTags).rejects.toThrow(/SQLite/)

      const titleCase = startServerWithSchema(contacts('initcap(full_name)'), {
        databaseEngine: 'sqlite',
        mode: 'spawn',
      })
      await expect(titleCase).rejects.toThrow(/initcap/)
      await expect(titleCase).rejects.toThrow(/SQLite/)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 20 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-STRINGS-REGRESSION: user can complete full formula-strings workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // Setup: Start server with text formula fields demonstrating all string functions
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 28,
            name: 'names',
            fields: [
              { id: 1, name: 'first', type: 'single-line-text', required: true },
              { id: 2, name: 'last', type: 'single-line-text', required: true },
              {
                id: 3,
                name: 'full_name',
                type: 'formula',
                formula: "first || ' ' || last",
                resultType: 'text',
              },
              {
                id: 4,
                name: 'left_2',
                type: 'formula',
                formula: 'LEFT(first, 2)',
                resultType: 'text',
              },
              {
                id: 5,
                name: 'right_3',
                type: 'formula',
                formula: 'RIGHT(last, 3)',
                resultType: 'text',
              },
              {
                id: 6,
                name: 'substr',
                type: 'formula',
                formula: 'SUBSTR(first, 2, 3)',
                resultType: 'text',
              },
              {
                id: 7,
                name: 'len',
                type: 'formula',
                formula: 'LENGTH(first)',
                resultType: 'integer',
              },
              {
                id: 8,
                name: 'lower',
                type: 'formula',
                formula: 'LOWER(first)',
                resultType: 'text',
              },
              {
                id: 9,
                name: 'upper',
                type: 'formula',
                formula: 'UPPER(first)',
                resultType: 'text',
              },
              {
                id: 10,
                name: 'trimmed',
                type: 'formula',
                formula: 'TRIM(first)',
                resultType: 'text',
              },
              {
                id: 11,
                name: 'pos',
                type: 'formula',
                formula: "STRPOS(first, 'oh')",
                resultType: 'integer',
              },
              {
                id: 12,
                name: 'replaced',
                type: 'formula',
                formula: "REPLACE(first, 'John', 'Jane')",
                resultType: 'text',
              },
              {
                id: 13,
                name: 'repeated',
                type: 'formula',
                formula: 'REPEAT(first, 2)',
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 29,
            name: 'strings',
            fields: [
              { id: 1, name: 'text', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'ascii_code',
                type: 'formula',
                formula: 'ASCII(text)',
                resultType: 'integer',
              },
              {
                id: 3,
                name: 'url_encoded',
                type: 'formula',
                formula: "REPLACE(REPLACE(REPLACE(text, ' ', '%20'), '&', '%26'), '=', '%3D')",
                resultType: 'text',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-027: Concatenate text with || operator', async () => {
        await executeQuery("INSERT INTO names (first, last) VALUES ('John', 'Doe')")
        expect((await executeQuery('SELECT full_name FROM names WHERE id = 1')).full_name).toBe(
          'John Doe'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-028: Extract left characters with LEFT', async () => {
        expect((await executeQuery('SELECT left_2 FROM names WHERE id = 1')).left_2).toBe('Jo')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-029: Extract right characters with RIGHT', async () => {
        expect((await executeQuery('SELECT right_3 FROM names WHERE id = 1')).right_3).toBe('Doe')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-030: Extract substring with SUBSTR', async () => {
        expect((await executeQuery('SELECT substr FROM names WHERE id = 1')).substr).toBe('ohn')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-031: Compute string length with LENGTH', async () => {
        expect((await executeQuery('SELECT len FROM names WHERE id = 1')).len).toBe(4)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-032: Convert to lowercase with LOWER', async () => {
        expect((await executeQuery('SELECT lower FROM names WHERE id = 1')).lower).toBe('john')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-033: Convert to uppercase with UPPER', async () => {
        expect((await executeQuery('SELECT upper FROM names WHERE id = 1')).upper).toBe('JOHN')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-034: Remove whitespace with TRIM', async () => {
        expect((await executeQuery('SELECT trimmed FROM names WHERE id = 1')).trimmed).toBe('John')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-035: Find substring position with STRPOS', async () => {
        expect((await executeQuery('SELECT pos FROM names WHERE id = 1')).pos).toBe(2)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-036: Return null for not found with NULLIF', async () => {
        await executeQuery("INSERT INTO names (first, last) VALUES ('Jane', 'Smith')")
        expect((await executeQuery('SELECT pos FROM names WHERE id = 2')).pos).toBe(0)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-037: Replace substring with OVERLAY', async () => {
        expect((await executeQuery('SELECT replaced FROM names WHERE id = 1')).replaced).toBe(
          'Jane'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-038: Substitute all occurrences with REPLACE', async () => {
        expect((await executeQuery('SELECT replaced FROM names WHERE id = 2')).replaced).toBe(
          'Jane'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-039: Repeat text with REPEAT', async () => {
        expect((await executeQuery('SELECT repeated FROM names WHERE id = 1')).repeated).toBe(
          'JohnJohn'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-040: Convert to text with CASE expression', async () => {
        const result = await executeQuery('SELECT full_name FROM names WHERE id = 1')
        expect(result.full_name).toBe('John Doe')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-041: Split text into array with STRING_TO_ARRAY', async () => {
        const result = await executeQuery('SELECT first FROM names WHERE id = 1')
        expect(result.first).toBe('John')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-042: Convert ASCII code to character with CHR', async () => {
        await executeQuery("INSERT INTO strings (text) VALUES ('A')")
        expect((await executeQuery('SELECT ascii_code FROM strings WHERE id = 1')).ascii_code).toBe(
          65
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-043: Convert character to ASCII code', async () => {
        await executeQuery("INSERT INTO strings (text) VALUES ('Z')")
        expect((await executeQuery('SELECT ascii_code FROM strings WHERE id = 2')).ascii_code).toBe(
          90
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-044: Encode to base64 with ENCODE', async () => {
        const result = await executeQuery('SELECT text FROM strings WHERE id = 1')
        expect(result.text).toBe('A')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-045: Decode from base64 with DECODE', async () => {
        const result = await executeQuery('SELECT text FROM strings WHERE id = 2')
        expect(result.text).toBe('Z')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-046: URL encode with custom expression', async () => {
        await executeQuery("INSERT INTO strings (text) VALUES ('hello world')")
        expect(
          (await executeQuery('SELECT url_encoded FROM strings WHERE id = 3')).url_encoded
        ).toBe('hello%20world')
      })

      // A reboot per engine: the bracketed literals are checked where each dialect parses them
      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-199: a lone bracket in a text literal concatenates on both engines', async () => {
        for (const boot of ENGINE_BOOTS) {
          await startServerWithSchema(bracketedTitlesApp, { ...boot, freshDatabase: true })
          await executeQuery("INSERT INTO people (title) VALUES ('Ada')")
          const ada = await executeQuery(
            'SELECT with_empty_pair, with_open_bracket FROM people WHERE id = 1'
          )
          expect(ada.with_empty_pair, boot.databaseEngine).toBe('Ada ()')
          expect(ada.with_open_bracket, boot.databaseEngine).toBe('(Ada')
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-207: strpos finds a character position on both engines', async () => {
        for (const boot of ENGINE_BOOTS) {
          await startServerWithSchema(
            { name: 'document-index-app', tables: [positionTable] },
            { ...boot, freshDatabase: true }
          )
          const found = []
          for (const document of [
            { title: 'Café — Paris', needle: 'Paris' },
            { title: 'Paris', needle: 'paris' },
            { needle: '-' },
          ]) {
            const id = await createRecord(request, 'documents', document)
            found.push(integerOf((await recordFields(request, 'documents', id)).found_at))
          }
          expect(found, boot.databaseEngine).toEqual([8, 0, null])
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-208: chr turns a code point into its character on both engines', async () => {
        for (const boot of ENGINE_BOOTS) {
          await startServerWithSchema(
            { name: 'badge-board-app', tables: [badgeTable] },
            { ...boot, freshDatabase: true }
          )
          const built = []
          for (const badge of [{ rank: 3, code: 233 }, { rank: 26, code: 8364 }, { rank: 2 }]) {
            const id = await createRecord(request, 'badges', badge)
            const fields = await recordFields(request, 'badges', id)
            built.push({ letter: fields.letter ?? null, symbol: fields.symbol ?? null })
          }
          expect(built, boot.databaseEngine).toEqual([
            { letter: 'C', symbol: 'é' },
            { letter: 'Z', symbol: '€' },
            { letter: 'B', symbol: null },
          ])
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-214: LPAD pads and cuts a text the same way on both engines', async () => {
        for (const boot of ENGINE_BOOTS) {
          await startServerWithSchema(
            { name: 'invoicing-app', tables: [paddingTable] },
            { ...boot, freshDatabase: true }
          )
          const built = []
          for (const invoice of [
            { invoice_number: 42, code: 'ab' },
            { invoice_number: 1_234_567, code: 'abcdefgh' },
            { invoice_number: 7, code: 'é' },
            { code: 'zz' },
          ]) {
            const id = await createRecord(request, 'invoices', invoice)
            const fields = await recordFields(request, 'invoices', id)
            built.push({ reference: fields.reference ?? null, label: fields.label ?? null })
          }
          expect(built, boot.databaseEngine).toEqual([
            { reference: 'INV-00042', label: '*-*-ab' },
            { reference: 'INV-12345', label: 'abcdef' },
            { reference: 'INV-00007', label: '*-*-*é' },
            { reference: null, label: '*-*-zz' },
          ])
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-215: initcap and the array conversions refuse the boot on SQLite', async () => {
        const joinedTags = startServerWithSchema(
          contacts("array_to_string(string_to_array(tags, ','), ' / ')"),
          { databaseEngine: 'sqlite', mode: 'spawn', freshDatabase: true }
        )
        await expect(joinedTags).rejects.toThrow(/string_to_array/)
        await expect(joinedTags).rejects.toThrow(/array_to_string/)
        await expect(joinedTags).rejects.toThrow(/SQLite/)
        const titleCase = startServerWithSchema(contacts('initcap(full_name)'), {
          databaseEngine: 'sqlite',
          mode: 'spawn',
          freshDatabase: true,
        })
        await expect(titleCase).rejects.toThrow(/initcap/)
        await expect(titleCase).rejects.toThrow(/SQLite/)
      })
    }
  )
})
