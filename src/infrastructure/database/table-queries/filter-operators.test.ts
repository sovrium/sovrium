/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  matchesWorkedOut,
  projectWorkedOut,
} from '@/domain/models/app/tables/worked-out-comparison-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { generateSqlCondition } from './filter-ddl-text'
import { filterLeafFragment, generateSqlConditionFragment } from './filter-operators'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const PG = { dialect: 'postgres' } as const

const dockerReachable = postgresContainerGate(
  'filter-operators',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe('generateSqlCondition — set membership', () => {
  test('in lists the values', () => {
    expect(generateSqlCondition('stage', 'in', ['Won', 'Lost'], PG)).toBe(
      "stage IN ('Won', 'Lost')"
    )
  })

  test('in over an empty list matches nothing', () => {
    expect(generateSqlCondition('stage', 'in', [], PG)).toBe('1 = 0')
  })

  test('notIn leaves out the listed values and a row with no value', () => {
    expect(generateSqlCondition('stage', 'notIn', ['Won', 'Lost'], PG)).toBe(
      "(stage IS NOT NULL AND stage NOT IN ('Won', 'Lost'))"
    )
  })

  test('notIn over an empty list leaves out only a row with no value', () => {
    expect(generateSqlCondition('stage', 'notIn', [], PG)).toBe('stage IS NOT NULL')
  })

  test('notIn drops a missing member, which would leave out every row', () => {
    expect(generateSqlCondition('stage', 'notIn', ['Won', null], PG)).toBe(
      "(stage IS NOT NULL AND stage NOT IN ('Won'))"
    )
    expect(generateSqlCondition('stage', 'notIn', [null], PG)).toBe('stage IS NOT NULL')
  })

  test('a single value is a list of one, never an equality', () => {
    expect(generateSqlCondition('stage', 'notIn', 'Won', PG)).toBe(
      "(stage IS NOT NULL AND stage NOT IN ('Won'))"
    )
    expect(generateSqlCondition('stage', 'in', 'Won', PG)).toBe("stage IN ('Won')")
  })
})

describe('generateSqlConditionFragment — set membership', () => {
  const dialect = new PgDialect()
  const render = (operator: string, value: unknown) =>
    dialect.sqlToQuery(
      sql`${generateSqlConditionFragment(beyondOrganizations(dialectOf('postgres')), 'stage', operator, value)}`
    )

  test('notIn binds each member and leaves out a row with no value', () => {
    expect(render('notIn', ['Won', 'Lost'])).toEqual({
      sql: '("stage" IS NOT NULL AND "stage" NOT IN ($1, $2))',
      params: ['Won', 'Lost'],
    })
  })

  test('notIn over an empty list, or a list of nulls, leaves out only a row with no value', () => {
    expect(render('notIn', [])).toEqual({ sql: '"stage" IS NOT NULL', params: [] })
    expect(render('notIn', [null])).toEqual({ sql: '"stage" IS NOT NULL', params: [] })
  })

  test('notIn drops a missing member and keeps the others', () => {
    expect(render('notIn', ['Won', null])).toEqual({
      sql: '("stage" IS NOT NULL AND "stage" NOT IN ($1))',
      params: ['Won'],
    })
  })

  test('a single value is a list of one, never an equality', () => {
    expect(render('notIn', 'Won')).toEqual({
      sql: '("stage" IS NOT NULL AND "stage" NOT IN ($1))',
      params: ['Won'],
    })
    expect(render('in', 'Won')).toEqual({ sql: '"stage" IN ($1)', params: ['Won'] })
  })
})

describe('notContains — the negation of contains, never an equality', () => {
  const dialect = new PgDialect()
  const render = (value: unknown) =>
    dialect.sqlToQuery(
      sql`${generateSqlConditionFragment(beyondOrganizations(dialectOf('postgres')), 'title', 'notContains', value)}`
    )

  test('the bound fragment keeps the rows without the text and the rows with no value', () => {
    expect(render('the')).toEqual({
      sql: `("title" IS NULL OR lower(CAST("title" AS TEXT)) NOT LIKE lower($1) ESCAPE '\\')`,
      params: ['%the%'],
    })
  })

  test('the bound fragment escapes LIKE metacharacters like contains does', () => {
    expect(render('50%').params).toEqual(['%50\\%%'])
  })

  test('the DDL string keeps the rows with no value and folds case', () => {
    const condition = generateSqlCondition('title', 'notContains', 'the', PG)
    expect(
      condition.startsWith('(title IS NULL OR LOWER(CAST(title AS TEXT)) NOT LIKE LOWER(')
    ).toBe(true)
    expect(condition).not.toContain('title = ')
  })
})

describe('contains — case-folded over the column read as text', () => {
  const dialect = new PgDialect()

  test('casts the column, so a key or a date column folds on PostgreSQL instead of erroring', () => {
    const query = dialect.sqlToQuery(
      sql`${generateSqlConditionFragment(beyondOrganizations(dialectOf('postgres')), 'event', 'contains', '42')}`
    )
    expect(query).toEqual({
      sql: `lower(CAST("event" AS TEXT)) LIKE lower($1) ESCAPE '\\'`,
      params: ['%42%'],
    })
  })

  test('the DDL string casts the column too, so a view filtering a date column can be created', () => {
    expect(generateSqlCondition('due_date', 'contains', '2026-11', PG)).toBe(
      `LOWER(CAST(due_date AS TEXT)) LIKE LOWER('%2026-11%') ESCAPE '\\'`
    )
    expect(generateSqlCondition('amount', 'startsWith', '4', PG)).toStartWith(
      'LOWER(CAST(amount AS TEXT)) LIKE LOWER('
    )
    expect(generateSqlCondition('amount', 'endsWith', '9', PG)).toStartWith(
      'LOWER(CAST(amount AS TEXT)) LIKE LOWER('
    )
  })
})

describe('an operator neither compiler knows fails closed', () => {
  test('the bound fragment throws instead of compiling an equality', () => {
    expect(() =>
      generateSqlConditionFragment(
        beyondOrganizations(dialectOf('postgres')),
        'status',
        'notEqual',
        'archived'
      )
    ).toThrow('notEqual')
  })

  test('the DDL string throws instead of compiling an equality', () => {
    expect(() => generateSqlCondition('status', 'notEqual', 'archived', PG)).toThrow('notEqual')
  })
})

/**
 * The compilers' refusal is typed: an unknown operator is reported as a
 * refusal naming the operator, which the repositories pass through and the
 * API answers 400 — never a bare `Error` that a database wrapper turns into a
 * 500.
 */
const refusalOf = (compile: () => unknown): unknown => {
  try {
    compile()
  } catch (refusal) {
    return refusal
  }
  return undefined
}

describe('an operator neither compiler knows is a typed refusal', () => {
  test('the bound fragment refuses with the operator named', () => {
    const refusal = refusalOf(() =>
      generateSqlConditionFragment(
        beyondOrganizations(dialectOf('postgres')),
        'status',
        'notEqual',
        'archived'
      )
    )
    expect(refusal).toMatchObject({ _tag: 'UncompilableFilterOperatorError', operator: 'notEqual' })
    expect((refusal as Error).message).toContain('"notEqual"')
  })

  test('the DDL string refuses with the same refusal', () => {
    const refusal = refusalOf(() => generateSqlCondition('status', 'notEqual', 'archived', PG))
    expect(refusal).toMatchObject({ _tag: 'UncompilableFilterOperatorError', operator: 'notEqual' })
  })
})

/** One leaf as the runtime asks it of PostgreSQL. */
const askedOfPostgres = (leaf: Parameters<typeof filterLeafFragment>[1]) =>
  new PgDialect().sqlToQuery(
    sql`${filterLeafFragment(beyondOrganizations(dialectOf('postgres')), leaf)}`
  )

/** The SQL of a list of texts, their field read as a text. */
const sqlOfTexts = (value: readonly unknown[]) =>
  askedOfPostgres({ field: 'worked_out', operator: 'in', value, readAs: 'text' }).sql

describe('filterLeafFragment on PostgreSQL', () => {
  const leaf = { field: 'worked_out', operator: 'notEquals', value: 750 }

  test('casts to a number only what its type, or the pattern, lets through', () => {
    const { sql: asked, params } = askedOfPostgres({ ...leaf, readAs: 'number' })
    expect(params).toEqual(['^(?=.{1,255}$)-?[0-9]+([.][0-9]+)?$', 750])
    expect(asked.match(/CAST\((?!CASE WHEN )[^()]* AS (double precision|numeric)\)/g)).toBeNull()
  })

  test('reads a day or an instant at UTC, and casts to one only what its type lets through', () => {
    const { sql: asked } = askedOfPostgres({ ...leaf, value: '2026-03-01', readAs: 'text' })
    expect(asked).toContain("AS timestamptz) AT TIME ZONE 'UTC'")
    expect(asked).toContain("AS date), '275760-09-14') AS timestamp)")
    expect(asked).toContain("< '275760-09-13 00:00:00.001' THEN")
    expect(asked).not.toMatch(/CAST\("worked_out" AS (timestamptz|timestamp|date)\)/)
  })

  test('tells a number the driver gives from the text of one, as the database writes both', () => {
    const asked = askedOfPostgres({ ...leaf, operator: 'in', value: ['1', 1], readAs: 'text' })
    expect(asked.params.slice(-2)).toEqual(['1', 1])
    expect(asked.sql).toEndWith(', chr(31) || CAST(CAST($4 AS double precision) + 0 AS TEXT))')
  })

  test('writes twice in a text what marks a number', () => {
    const mark = String.fromCharCode(31)
    const { params } = askedOfPostgres({ ...leaf, value: `${mark}750`, readAs: 'text' })
    expect(params.at(-1)).toBe(`${mark}${mark}750`)
  })

  test('compares a word with the value as it is kept, and reads it for any other text', () => {
    expect(sqlOfTexts(['Big', 'Paris'])).toStartWith('(CAST("worked_out" AS TEXT) IN ($1, ')
    for (const other of ['750', '17:30', '2026-03-01', '{red}', 'NaN', 'Big ', '', 1]) {
      expect(sqlOfTexts(['Big', other])).toStartWith('regexp_replace(')
    }
    expect(sqlOfTexts([])).toStartWith('regexp_replace(')
  })

  test('leaves a condition naming no reading as it is', () => {
    expect(askedOfPostgres(leaf)).toMatchObject({ sql: '"worked_out" != $1', params: [750] })
  })
})

describe.skipIf(!dockerReachable)('the last instant JavaScript names, on PostgreSQL', () => {
  const LAST = '+275760-09-13T00:00:00.000Z'
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri(), { max: 1 })
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  /** Whether a list shows the one record holding `text` as `type`, and whether the record is given. */
  const bothOf = async (type: string, text: string, operator: string, value: unknown) => {
    const held = `(SELECT CAST('${text}' AS ${type}) AS worked_out) AS held`
    const clause = projectWorkedOut('undeclared', operator, value)
    const { sql: asked, params } = askedOfPostgres({ field: 'worked_out', ...clause! })
    const listed = await client.unsafe(`SELECT 1 FROM ${held} WHERE ${asked}`, params)
    // A query with a parameter, as the runtime asks, so that the driver reads a moment alike.
    const [row] = await client.unsafe(`SELECT worked_out FROM ${held} WHERE $1::int = 1`, [1])
    return [listed.length === 1, matchesWorkedOut('undeclared', operator, row.worked_out, value)]
  }

  test.each(['timestamp', 'timestamptz'])(
    'a %s reads alike in the list and in memory',
    async (type) => {
      // The driver cuts what is under a millisecond; a full one is past the last instant.
      for (const [clock, isLast] of [
        ['00:00:00', true],
        ['00:00:00.000001', true],
        ['00:00:00.0005', true],
        ['00:00:00.000999', true],
        ['00:00:00.001', false],
        ['00:00:01', false],
      ] as const) {
        const text = `275760-09-13 ${clock}+00`
        expect([clock, await bothOf(type, text, 'eq', LAST)]).toEqual([clock, [isLast, isLast]])
        expect([clock, await bothOf(type, text, 'in', [LAST, 'red'])]).toEqual([
          clock,
          [isLast, isLast],
        ])
        expect([clock, await bothOf(type, text, 'neq', LAST)]).toEqual([clock, [!isLast, !isLast]])
      }
    },
    60_000
  )
})
