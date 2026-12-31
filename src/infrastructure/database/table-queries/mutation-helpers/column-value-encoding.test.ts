/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect, beforeAll, afterAll, mock } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { NO_ENCRYPTED_COLUMNS } from '@/domain/models/app/tables/write-only-field-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { collectArrayColumnNames, encodeColumnValue, givenEntries } from './column-value-encoding'
import { buildInsertClauses } from './create-record-helpers'
import { buildUpdateSetClauseCRUD, validateFieldsNotEmpty } from './update-helpers'
import type { SQL } from 'drizzle-orm'

/**
 * INSERT and UPDATE must encode a field value IDENTICALLY.
 *
 * An array bound with a plain `sql\`${value}\`` becomes a SQL ROW CONSTRUCTOR,
 * so a one-element array binds to `($1)` — legal scalar syntax — and the write
 * would report success having stored the bare scalar where the array belongs.
 * Both write paths take the one decision these tests hold.
 *
 * These tests compile the fragment through drizzle's own dialect and assert the
 * RENDERED SQL together with the BOUND PARAMETERS. Both halves matter: the SQL
 * text alone cannot show that a value was parameterised rather than inlined,
 * which is the standing-rule-S3 property, and a test that merely checks a
 * fragment `toBeDefined()` would pass just as happily on a broken encoding as
 * on the correct one.
 *
 * The encoders take their dialect, and these ask for PostgreSQL: it is the only
 * dialect with a native array type, and therefore the only one where the
 * array/JSON distinction is observable at all.
 */

beforeAll(() => {
  mock.restore()
})

afterAll(() => {
  mock.restore()
})

const dialect = new PgDialect()

type Rendered = { readonly sql: string; readonly params: readonly unknown[] }

const compile = (fragment: unknown): Rendered => {
  const { sql, params } = dialect.sqlToQuery(fragment as SQL)
  return { sql, params }
}

/** How an INSERT encodes a single field's value. */
const insertValue = (
  field: string,
  value: unknown,
  arrayColumnTypes: Readonly<Record<string, string>> = {}
): Rendered =>
  compile(
    buildInsertClauses(
      { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
      { [field]: value },
      arrayColumnTypes,
      NO_ENCRYPTED_COLUMNS
    ).valuesClause
  )

/** How an UPDATE encodes a single field's value, with the `"col" = ` prefix removed. */
const updateValue = (
  field: string,
  value: unknown,
  arrayColumnTypes: Readonly<Record<string, string>> = {}
): Rendered => {
  const rendered = compile(
    buildUpdateSetClauseCRUD(
      { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
      [[field, value]],
      arrayColumnTypes,
      NO_ENCRYPTED_COLUMNS
    )
  )
  return { sql: rendered.sql.replace(new RegExp(`^"${field}" = `), ''), params: rendered.params }
}

/** An array bound as ONE `text[]` parameter — never expanded into a row constructor. */
const boundTextArray = (values: readonly string[]): Rendered => ({
  sql: '$1::text[]',
  params: [values],
})

/** A JSON value bound as ONE text parameter that PostgreSQL parses into `jsonb`. */
const boundJsonb = (json: string): Rendered => ({ sql: '$1::text::jsonb', params: [json] })

/** A value handed to the driver separately renders as a placeholder. */
const bound = (value: unknown): Rendered => ({ sql: '$1', params: [value] })

describe('column value encoding', () => {
  describe('a genuine SQL array column (text[], as multi-select declares)', () => {
    const arrayColumn = { tags: 'ARRAY' } as const

    test('INSERT and UPDATE both bind a native array', () => {
      const expected = boundTextArray(['urgent', 'archived'])
      expect(insertValue('tags', ['urgent', 'archived'], arrayColumn)).toEqual(expected)
      expect(updateValue('tags', ['urgent', 'archived'], arrayColumn)).toEqual(expected)
    })

    test('a ONE-element array is still an array, on both paths', () => {
      // The shape a naive bind turns into `($1)` — legal scalar syntax — which
      // silently stores the bare string where the array belongs.
      const expected = boundTextArray(['urgent'])
      expect(insertValue('tags', ['urgent'], arrayColumn)).toEqual(expected)
      expect(updateValue('tags', ['urgent'], arrayColumn)).toEqual(expected)
    })

    test('an empty array is still an array, on both paths', () => {
      const expected = boundTextArray([])
      expect(insertValue('tags', [], arrayColumn)).toEqual(expected)
      expect(updateValue('tags', [], arrayColumn)).toEqual(expected)
    })

    test('a single quote inside an element reaches the driver as data, on both paths', () => {
      // Standing rule S3: the element is bound, so the statement text never
      // carries it and nothing has to be escaped.
      const expected = boundTextArray(["O'Brien"])
      expect(insertValue('tags', ["O'Brien"], arrayColumn)).toEqual(expected)
      expect(updateValue('tags', ["O'Brien"], arrayColumn)).toEqual(expected)
    })

    test('number and boolean elements bind as their text, as the column stores them', () => {
      const expected = boundTextArray(['1', 'true'])
      expect(insertValue('tags', [1, true], arrayColumn)).toEqual(expected)
      expect(updateValue('tags', [1, true], arrayColumn)).toEqual(expected)
    })

    test('an array of OBJECTS stays JSON — there is no text[] spelling for it', () => {
      const expected = boundJsonb('[{"id":1}]')
      expect(insertValue('tags', [{ id: 1 }], arrayColumn)).toEqual(expected)
      expect(updateValue('tags', [{ id: 1 }], arrayColumn)).toEqual(expected)
    })
  })

  describe('a JSONB column receiving an array (multiple-attachments)', () => {
    test('INSERT and UPDATE both bind JSON', () => {
      const types = { attachments: 'jsonb' } as const
      const expected = boundJsonb('["a.png","b.pdf"]')
      expect(insertValue('attachments', ['a.png', 'b.pdf'], types)).toEqual(expected)
      expect(updateValue('attachments', ['a.png', 'b.pdf'], types)).toEqual(expected)
    })
  })

  describe('no column-type map supplied (the caller could not introspect)', () => {
    test('an array falls back to JSON on both paths', () => {
      // The safe asymmetry: JSON into a real array column fails LOUDLY, whereas
      // guessing text[] for a JSONB column would silently corrupt it.
      const expected = boundJsonb('["urgent"]')
      expect(insertValue('tags', ['urgent'])).toEqual(expected)
      expect(updateValue('tags', ['urgent'])).toEqual(expected)
    })
  })

  describe('non-array values', () => {
    test('a plain object is bound JSON on both paths', () => {
      const expected = boundJsonb('{"path":"/x"}')
      expect(insertValue('meta', { path: '/x' })).toEqual(expected)
      expect(updateValue('meta', { path: '/x' })).toEqual(expected)
    })

    test('an apostrophe inside an object never reaches the statement text', () => {
      const expected = boundJsonb(`{"name":"O'Brien"}`)
      expect(insertValue('meta', { name: "O'Brien" })).toEqual(expected)
      expect(updateValue('meta', { name: "O'Brien" })).toEqual(expected)
    })

    test('a scalar is BOUND, never inlined, on both paths', () => {
      // Standing rule S3. The apostrophe is the injection vector this forecloses:
      // it reaches the driver as data, and never appears in the statement text.
      expect(insertValue('name', "O'Brien")).toEqual(bound("O'Brien"))
      expect(updateValue('name', "O'Brien")).toEqual(bound("O'Brien"))
    })

    test('null is bound on both paths', () => {
      expect(insertValue('name', null)).toEqual(bound(null))
      expect(updateValue('name', null)).toEqual(bound(null))
    })

    test('a number and a boolean are bound on both paths', () => {
      expect(insertValue('count', 3)).toEqual(bound(3))
      expect(updateValue('count', 3)).toEqual(bound(3))
      expect(insertValue('active', true)).toEqual(bound(true))
      expect(updateValue('active', true)).toEqual(bound(true))
    })
  })

  describe('column-name validation is enforced on both paths', () => {
    test('INSERT rejects an injected column name', () => {
      expect(() =>
        buildInsertClauses(
          { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
          { 'a; DROP TABLE t;--': 'x' },
          {},
          NO_ENCRYPTED_COLUMNS
        )
      ).toThrow('Invalid column name')
    })

    test('UPDATE rejects an injected column name', () => {
      expect(() =>
        buildUpdateSetClauseCRUD(
          { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
          [['a; DROP TABLE t;--', 'x']],
          {},
          NO_ENCRYPTED_COLUMNS
        )
      ).toThrow('Invalid column name')
    })
  })
})

/**
 * A batch write resolves array encodings for the WHOLE batch with one
 * introspection round-trip, so the column list it looks up is the de-duplicated
 * union across records — not a per-record list. A batch whose first record
 * happens to omit an array field must still encode that field correctly for the
 * later records that carry it.
 */
describe('collectArrayColumnNames', () => {
  test('returns nothing when no value is array-shaped', () => {
    expect(collectArrayColumnNames([{ title: 'Hotfix', count: 3, meta: { a: 1 } }])).toEqual([])
  })

  test('unions array columns across records and de-duplicates', () => {
    const names = collectArrayColumnNames([
      { title: 'Release notes', tags: ['Urgent'] },
      { title: 'Press kit', attachments: ['a.png', 'b.pdf'] },
      { title: 'Hotfix', tags: ['Urgent', 'Archived'] },
    ])

    expect([...names].sort()).toEqual(['attachments', 'tags'])
  })

  test('reports an empty array, which is still array-shaped', () => {
    expect(collectArrayColumnNames([{ tags: [] }])).toEqual(['tags'])
  })
})

/**
 * drizzle binds no parameter for `undefined` and emits nothing, so an encoded
 * `undefined` would leave `"col" = ` with no value and the statement would fail
 * to parse. A key holding `undefined` is absent on every write path; the
 * encoder refuses one outright, so no path can reach the empty fragment by
 * forgetting to drop it.
 */
describe('an undefined value', () => {
  test('is refused by the encoder instead of leaving an empty fragment', () => {
    expect(() => encodeColumnValue('postgres', undefined, undefined)).toThrow(
      'Cannot write an undefined value'
    )
    expect(() => encodeColumnValue('sqlite', undefined, 'ARRAY')).toThrow(
      'Cannot write an undefined value'
    )
  })

  test('is refused by the UPDATE clause builder rather than compiled to `"col" = `', () => {
    expect(() =>
      buildUpdateSetClauseCRUD(
        { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
        [['title', undefined]],
        {},
        NO_ENCRYPTED_COLUMNS
      )
    ).toThrow('Cannot write an undefined value')
  })

  test('still lets null through, bound, because null is how a field is cleared', () => {
    expect(compile(encodeColumnValue('postgres', null, undefined))).toEqual(bound(null))
  })

  test('is dropped as an absent key, keeping the given entries in order', () => {
    expect(givenEntries({ title: 'Hotfix', notes: undefined, done: false, owner: null })).toEqual([
      ['title', 'Hotfix'],
      ['done', false],
      ['owner', null],
    ])
  })

  test('leaves an UPDATE writing only the given columns', async () => {
    const entries = await validateFieldsNotEmpty({ title: 'Hotfix', notes: undefined })
    expect(
      compile(
        buildUpdateSetClauseCRUD(
          { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
          entries,
          {},
          NO_ENCRYPTED_COLUMNS
        )
      )
    ).toEqual({
      sql: '"title" = $1',
      params: ['Hotfix'],
    })
  })

  test('makes an UPDATE of nothing else an empty write, refused by name', async () => {
    await expect(validateFieldsNotEmpty({ notes: undefined })).rejects.toThrow(
      'Cannot update record with no fields'
    )
  })

  test('leaves an INSERT writing only the given columns', () => {
    expect(
      buildInsertClauses(
        { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
        { notes: undefined },
        {},
        NO_ENCRYPTED_COLUMNS
      ).valuesClause
    ).toBeUndefined()
    const clauses = buildInsertClauses(
      { dialect: beyondOrganizations(dialectOf('postgres')), tableName: 'records' },
      { title: 'Hotfix', notes: undefined },
      {},
      NO_ENCRYPTED_COLUMNS
    )
    expect(compile(clauses.valuesClause)).toEqual(bound('Hotfix'))
  })
})
