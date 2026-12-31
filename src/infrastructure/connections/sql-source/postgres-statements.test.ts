/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  columnsStatement,
  countStatement,
  deleteStatement,
  getStatement,
  insertStatement,
  listStatement,
  updateStatement,
} from './postgres-statements'

const table = {
  name: 'customers',
  source: {
    connection: 'ops-db',
    table: 'crm.customers',
    primaryKey: 'customer_id',
    columns: { email: 'email_address' },
  },
  fields: [
    { name: 'customer_id', type: 'integer' },
    { name: 'company', type: 'single-line-text' },
    { name: 'email', type: 'email' },
    { name: 'tier', type: 'single-select' },
  ],
}

/** Names and values a caller might send to break out of a statement. */
const HOSTILE_VALUES = [
  "x'; DROP TABLE crm.customers; --",
  'a"b',
  'back`tick',
  '/* comment */',
  'nul\u0000byte',
  '%_\\',
]

const query = (extra: Record<string, unknown>) =>
  ({ table, projection: ['company', 'email'], filter: undefined, ...extra }) as never

const list = (filter: unknown) =>
  listStatement(query({ operation: 'list', filter, sort: [], limit: 1, offset: 0 }))

describe('the PostgreSQL writer', () => {
  test('quotes every name and binds every value of a list', () => {
    const statement = listStatement(
      query({
        operation: 'list',
        filter: {
          and: [
            { field: 'tier', operator: 'neq', value: 'gold' },
            {
              or: HOSTILE_VALUES.map((value) => ({
                field: 'company',
                operator: 'contains',
                value,
              })),
            },
          ],
        },
        sort: [{ field: 'company', direction: 'desc' }],
        limit: 100,
        offset: 0,
      })
    )
    expect(statement.text).toContain(
      'SELECT "customer_id" AS "c0", "company" AS "c1", "email_address" AS "c2", ('
    )
    expect(statement.text).toContain(' FROM "crm"."customers" WHERE')
    for (const value of HOSTILE_VALUES) expect(statement.text).not.toContain(value)
    expect(statement.params).toContain('gold')
    expect(statement.text).toContain('ORDER BY "company" DESC NULLS LAST, "customer_id" ASC')
  })

  test('counts under the same filter', () => {
    const statement = countStatement(
      query({
        operation: 'list',
        filter: { field: 'tier', operator: 'equals', value: 'standard' },
        sort: [],
        limit: 1,
        offset: 0,
      })
    )
    expect(statement.text).toBe('SELECT count(*) FROM "crm"."customers" WHERE "tier" = $1')
    expect(statement.params).toEqual(['standard'])
  })

  test('reads, updates and deletes one row by its key, inside the filter', () => {
    const filter = { field: 'tier', operator: 'neq', value: 'gold' }
    expect(getStatement(query({ operation: 'get', recordId: '3', filter })).text).toContain(
      'WHERE ("customer_id" = $1 AND "tier" <> $2) LIMIT 1'
    )
    const update = updateStatement(
      query({ operation: 'update', recordId: '3', filter, values: { email: HOSTILE_VALUES[0] } })
    )
    expect(update.text).toStartWith('UPDATE "crm"."customers" SET "email_address" = $1 WHERE')
    expect(update.params).toContain(HOSTILE_VALUES[0])
    expect(deleteStatement(query({ operation: 'delete', recordId: '3', filter })).text).toContain(
      'RETURNING "customer_id"'
    )
  })

  test('has the database refuse a row over 1 MiB or a page over 64 MiB before sending it', () => {
    const statement = listStatement(query({ operation: 'list', sort: [], limit: 100, offset: 0 }))
    expect(statement.text).toStartWith('SELECT "c0", "c1", "c2" FROM (SELECT sovrium_page.*')
    expect(statement.text).toContain('coalesce(octet_length(CAST("company" AS text)), 0)::bigint')
    expect(statement.text).toContain('OVER (ROWS UNBOUNDED PRECEDING) AS sovrium_total')
    expect(statement.params).toEqual(
      expect.arrayContaining([1_048_576, 67_108_864, 'sovrium-row-over-limit:'])
    )
    const one = getStatement(query({ operation: 'get', recordId: '3' }))
    expect(one.text).toContain('CAST($')
    expect(one.text).toContain('AS integer)')
  })

  test('inserts the values bound, the columns quoted', () => {
    const insert = insertStatement(
      query({ operation: 'create', values: { company: 'a"b', email: 'x@y.example' } })
    )
    expect(insert.text).toStartWith(
      'INSERT INTO "crm"."customers" ("company", "email_address") VALUES ($1, $2)'
    )
    expect(insert.params).toEqual(['a"b', 'x@y.example'])
  })

  test('refuses an operator it does not know, and a field the table does not declare', () => {
    expect(() => list({ field: 'tier', operator: 'regex', value: '.*' })).toThrow()
    expect(() => list({ field: 'password', operator: 'equals', value: 'x' })).toThrow()
  })

  test("reads the outside table's columns, their types and whether they accept NULL", () => {
    const statement = columnsStatement(table as never)
    expect(statement.params).toEqual(['crm', 'customers'])
    expect(statement.text).toContain('is_nullable')
  })

  test('writes a decimal or a wide integer back from the exact text it was read as', () => {
    const statement = updateStatement(
      query({
        operation: 'update',
        recordId: '9007199254740993',
        values: { company: '12345678901234567.25' },
      })
    )
    expect(statement.params).toContain('12345678901234567.25')
    expect(statement.params).toContain('9007199254740993')
  })

  test("matches a person's address without regard to capitals, the address bound", () => {
    const statement = list({
      field: 'email',
      operator: 'equalsIgnoringCase',
      value: 'Bruno.Morel@Example',
    })
    expect(statement.text).toContain('lower("email_address") = lower($1)')
    expect(statement.params[0]).toBe('Bruno.Morel@Example')
  })
})
