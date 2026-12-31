/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { configSqlRefusal, postgresOnlyRefusalWarnings } from './config-sql-validation'

const app = (table: object, postgres?: object) => ({
  tables: [{ name: 'orders', ...table }],
  ...(postgres === undefined ? {} : { postgres }),
})

describe('configSqlRefusal', () => {
  test('names the view, the constraint, the index and the domain', () => {
    expect(
      configSqlRefusal(app({ views: [{ id: 'totals', query: 'SELECT 1; SELECT 2' }] }), 'postgres')
    ).toBe(
      `The query of the view "totals" of table "orders" holds a second statement after the semicolon at position 9: a view's query is one SELECT, which may end with semicolons and comments, so remove what follows the first statement instead.`
    )
    expect(
      configSqlRefusal(app({ constraints: [{ name: 'chk', check: 'a > 0;' }] }), 'sqlite')
    ).toContain(
      'The check of the constraint "chk" of table "orders" holds a semicolon at position 6'
    )
    expect(
      configSqlRefusal(
        app({ unique: [{ fields: ['amount'], where: 'deleted_at IS NULL -- live' }] }),
        'sqlite'
      )
    ).toContain(
      'The where condition of the unique rule over amount of table "orders" ends inside a -- comment'
    )
    expect(
      configSqlRefusal(
        app(
          {},
          { types: [{ name: 'positive', kind: 'domain', base: 'numeric', check: "VALUE > 0 'x" }] }
        ),
        'postgres'
      )
    ).toBe(
      'The check of the domain "positive" in postgres.types leaves a string open at its end: close it instead.'
    )
  })

  test('passes an app whose pieces each read as one statement', () => {
    expect(
      configSqlRefusal(
        app({
          views: [{ id: 'totals', query: 'SELECT 1 AS n; -- end' }],
          constraints: [{ name: 'chk', check: 'amount > 0' }],
          unique: [{ fields: ['amount'], where: 'deleted_at IS NULL' }],
        }),
        'postgres'
      )
    ).toBeUndefined()
  })
})

describe('postgresOnlyRefusalWarnings', () => {
  test('warns for a piece only PostgreSQL refuses, naming it with PostgreSQL clause', () => {
    expect(
      postgresOnlyRefusalWarnings(
        app({ views: [{ id: 'report', query: 'SELECT amount AS montant_é FROM orders' }] })
      )
    ).toEqual([
      'a start on PostgreSQL refuses this, though SQLite accepts it: The query of the view "report" of table "orders" holds the character "é" at position 26 outside quoted text: on PostgreSQL write a name holding it between double quotes instead.',
    ])
  })

  test('says nothing of a piece both engines accept, or one SQLite refuses too', () => {
    expect(
      postgresOnlyRefusalWarnings(
        app({
          views: [
            { id: 'ok', query: 'SELECT amount FROM orders' },
            { id: 'both', query: 'SELECT 1; SELECT 2' },
          ],
        })
      )
    ).toEqual([])
  })
})
