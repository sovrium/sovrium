/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  callSql,
  castSql,
  commentRoleDdl,
  createContextViewDdl,
  createFunctionDdl,
  createFunctionRoleDdl,
  dollarTagFor,
  functionContextName,
  functionRoleName,
  grantMembershipDdl,
  quoteName,
  signatureOf,
} from './postgres-functions-ddl'
import type { PostgresFunction } from '@/domain/models/app/postgres'

const REVENUE: PostgresFunction = {
  name: 'customer_revenue',
  arguments: [
    { name: 'customer', type: 'integer' },
    { name: 'min_amount', type: 'numeric(12,2)' },
  ],
  returns: 'numeric',
  language: 'sql',
  body: 'SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer',
  call: ['member'],
}

describe('names', () => {
  test('a role belongs to one database and one app role; a context to one app role', () => {
    expect(functionRoleName('shop', 'member')).toMatch(/^sovrium_[0-9a-f]{16}$/)
    expect(functionRoleName('shop', 'member')).toBe(functionRoleName('shop', 'member'))
    expect(functionRoleName('shop', 'member')).not.toBe(functionRoleName('other', 'member'))
    expect(functionRoleName('shop', 'member')).not.toBe(functionRoleName('shop', 'admin'))
    expect(functionContextName('member')).toMatch(/^sovrium_fn_[0-9a-f]{12}$/)
  })

  test('a name is quoted after the name rule, and one outside it is refused', () => {
    expect(quoteName('orders')).toBe('"orders"')
    expect(() => quoteName('orders"; DROP TABLE x; --')).toThrow()
    expect(() => quoteName('Orders')).toThrow()
    expect(() => quoteName('x'.repeat(64))).toThrow()
  })
})

describe('the body quoting', () => {
  test('the tag is one the body does not contain', () => {
    expect(dollarTagFor('SELECT 1')).toBe('sovrium_body')
    expect(dollarTagFor('SELECT $sovrium_body$ x $sovrium_body$')).toBe('sovrium_body_1')
    expect(dollarTagFor('$sovrium_body$ $sovrium_body_1$')).toBe('sovrium_body_2')
  })

  test('a body ending its own quote stays one string', () => {
    const ddl = createFunctionDdl(
      { ...REVENUE, body: 'SELECT 1 $$; CREATE TABLE stray_marker (n int); --' },
      'sovrium_fn_abc'
    )
    expect(
      ddl.endsWith(
        'AS $sovrium_body$SELECT 1 $$; CREATE TABLE stray_marker (n int); --$sovrium_body$'
      )
    ).toBe(true)
  })
})

describe('the definitions', () => {
  test('a definer function with a fixed search path', () => {
    expect(createFunctionDdl(REVENUE, 'sovrium_fn_abc')).toBe(
      [
        'CREATE FUNCTION "sovrium_fn_abc"."customer_revenue"("customer" integer, "min_amount" numeric(12,2))',
        'RETURNS numeric',
        'LANGUAGE sql',
        'STABLE',
        'SECURITY DEFINER',
        'SET search_path = pg_catalog, "sovrium_fn_abc", pg_temp',
        `AS $sovrium_body$${REVENUE.body}$sovrium_body$`,
      ].join('\n')
    )
    expect(signatureOf(REVENUE, 'sovrium_fn_abc')).toBe(
      '"sovrium_fn_abc"."customer_revenue"(integer, numeric(12,2))'
    )
  })

  test('a function returning rows names its columns', () => {
    const ddl = createFunctionDdl(
      { ...REVENUE, returns: { table: [{ name: 'num', type: 'integer' }] } },
      'sovrium_fn_abc'
    )
    expect(ddl).toContain('RETURNS TABLE("num" integer)')
  })

  test('a context view selects its columns and leaves the trash out', () => {
    expect(
      createContextViewDdl({
        context: 'sovrium_fn_abc',
        view: 'orders',
        relation: 'orders',
        columns: [
          { name: 'id', character: false },
          { name: 'name', character: true },
        ],
        softDeleted: true,
      })
    ).toBe(
      'CREATE VIEW "sovrium_fn_abc"."orders" AS SELECT "id", "name"::text AS "name" FROM "public"."orders" WHERE "deleted_at" IS NULL'
    )
  })

  test('the role has none of the attributes, and its comment is one escaped literal', () => {
    expect(createFunctionRoleDdl('sovrium_0123456789abcdef')).toBe(
      'CREATE ROLE "sovrium_0123456789abcdef" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS'
    )
    expect(commentRoleDdl('sovrium_0123456789abcdef', "o'shop", 'member')).toContain("o''shop")
    expect(grantMembershipDdl('sovrium_0123456789abcdef', true)).toBe(
      'GRANT "sovrium_0123456789abcdef" TO CURRENT_USER WITH INHERIT FALSE, SET TRUE'
    )
  })
})

describe('the call', () => {
  const dialect = new PgDialect()

  test('arguments are bound parameters cast to their types', () => {
    const query = dialect.sqlToQuery(callSql(REVENUE, 'sovrium_fn_abc', ['1', null]))
    expect(query.sql).toBe(
      'SELECT to_jsonb("sovrium_fn_abc"."customer_revenue"($1::text::integer, $2::text::numeric(12,2))) AS "result"'
    )
    expect(query.params).toEqual(['1', null])
  })

  test('a value never reaches the text', () => {
    const query = dialect.sqlToQuery(callSql(REVENUE, 'c', ["1'); DROP TABLE orders; --", '2']))
    expect(query.sql).not.toContain('DROP')
  })

  test('a function returning rows is read one row past the cap', () => {
    const rows = {
      ...REVENUE,
      arguments: [],
      returns: { table: [{ name: 'num', type: 'integer' }] },
    }
    expect(dialect.sqlToQuery(callSql(rows, 'c', [])).sql).toBe(
      'SELECT jsonb_build_object($1::text, "r"."num") AS "row" FROM "c"."customer_revenue"() AS "r" LIMIT 1001'
    )
  })

  test('a type outside the grammar is never written', () => {
    expect(() => castSql('1', 'integer; DROP TABLE orders')).toThrow()
  })
})
