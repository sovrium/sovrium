/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { configSqlClause, readConfigSql, type SqlEngine } from './config-sql-reading'

const BOTH: readonly SqlEngine[] = ['postgres', 'sqlite']
const STRAY = 'CREATE TABLE stray_marker (n int)'
const query = (text: string, engine: SqlEngine) => readConfigSql(text, engine, 'query')
const condition = (text: string, engine: SqlEngine) => readConfigSql(text, engine, 'condition')
const refusalOf = (reading: ReturnType<typeof readConfigSql>) =>
  reading.ok ? undefined : reading.refusal

describe('what stays accepted', () => {
  const everywhere = [
    'SELECT c.name, SUM(o.amount) AS revenue FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.name',
    'WITH recent AS (SELECT * FROM orders WHERE amount > 0) SELECT count(*) FROM recent',
    'SELECT id, rank() OVER (PARTITION BY customer_id ORDER BY amount DESC) AS place FROM orders',
    'SELECT count(*) FILTER (WHERE amount > 100) AS big FROM orders',
    `SELECT 'a; b' AS s, "odd;name" FROM t`,
    'SELECT 1 /* a; b */ AS n',
    'SELECT 1 -- a; b\nAS n',
    'SELECT id,\r\n  amount\r\nFROM orders -- c\r\nWHERE amount > 0',
  ]
  test.each(BOTH.flatMap((engine) => everywhere.map((text) => [engine, text] as const)))(
    '%s: %p',
    (engine, text) => {
      expect(query(text, engine).ok).toBe(true)
    }
  )

  test.each([
    `SELECT data->>'name' AS name, data #> '{a,b}' AS ab FROM events`,
    `SELECT amount::numeric(12,2), '2026-11-13'::date AS day FROM orders`,
    `SELECT ARRAY[1,2,3] AS a, ARRAY['x;y', ']'] AS b, ARRAY[']'] AS c`,
    `SELECT $$it's; fine$$ AS s`,
    'SELECT $tag$a;b$tag$ AS s',
    'SELECT format($$%s$$, name) FROM t',
    `SELECT E'line\\nnext; \\'q\\'' AS s`,
    `SELECT U&'d\\0061t\\+000061' AS u`,
  ])('postgres: %p', (text) => {
    expect(query(text, 'postgres').ok).toBe(true)
  })

  test.each([`SELECT '?' AS q`, 'SELECT ":a"', 'SELECT 1 /* ? */', 'SELECT 1 AS a$b'])(
    'sqlite: no parameter in %p',
    (text) => {
      expect(query(text, 'sqlite').ok).toBe(true)
    }
  )

  test('sqlite: a parameter in a trailing comment', () => {
    expect(query('SELECT 1 AS n; -- $a', 'sqlite')).toEqual({
      ok: true,
      statement: 'SELECT 1 AS n',
    })
  })

  test.each([`SELECT data ? 'k' FROM t`, 'SELECT a::int', `SELECT tags @> ARRAY['x']`])(
    'postgres: operators, %p',
    (text) => {
      expect(query(text, 'postgres').ok).toBe(true)
    }
  )

  test('sqlite: brackets and backticks quote names', () => {
    expect(query('SELECT [order;id], `a``b;c` FROM t', 'sqlite').ok).toBe(true)
  })

  test.each(BOTH)(
    'a query ending with semicolons and a comment is written up to its first (%s)',
    (engine) => {
      for (const text of [
        'SELECT 1 AS n; -- totals',
        'SELECT 1 AS n;;  /* end */',
        'SELECT 1 AS n;  \n',
      ]) {
        expect(query(text, engine)).toEqual({ ok: true, statement: 'SELECT 1 AS n' })
      }
    }
  )

  test.each(BOTH)('conditions (%s)', (engine) => {
    for (const text of [
      'end_date > start_date',
      '(is_active = false) OR (email IS NOT NULL)',
      `status IN ('open', 'closed;archived')`,
      'deleted_at IS NULL',
      'VALUE > 0',
    ]) {
      expect(condition(text, engine).ok).toBe(true)
    }
  })
})

describe('what is refused', () => {
  test.each(BOTH)('a second statement (%s)', (engine) => {
    expect(refusalOf(query(`SELECT 1; ${STRAY}`, engine))).toEqual({
      kind: 'second-statement',
      position: 9,
    })
  })

  test.each(BOTH)('a carriage return ending a comment (%s)', (engine) => {
    expect(refusalOf(query('SELECT 1 AS a --\r; CREATE TABLE stray_cr (n int)', engine))).toEqual({
      kind: 'carriage-return',
      position: 17,
    })
  })

  test('brackets are code on PostgreSQL, a name on SQLite', () => {
    const text = `SELECT ARRAY['a]'] AS x; CREATE TABLE stray_bracket (n int); SELECT '1' AS y --'`
    expect(refusalOf(query(text, 'postgres'))).toEqual({ kind: 'second-statement', position: 24 })
    expect(query(text, 'sqlite').ok).toBe(true)
    expect(refusalOf(query('SELECT [order;id] FROM t', 'postgres'))).toEqual({
      kind: 'second-statement',
      position: 14,
    })
  })

  test('a dollar after a non-ASCII letter', () => {
    const text = 'SELECT 1 AS é$a$; CREATE TABLE stray_dollar (n int); SELECT 1 AS é$a$'
    expect(refusalOf(query(text, 'postgres'))).toEqual({
      kind: 'non-ascii',
      position: 13,
      character: 'é',
    })
    expect(refusalOf(query(text, 'sqlite'))).toEqual({ kind: 'second-statement', position: 17 })
  })

  test('an escape string continued on the next line, on PostgreSQL', () => {
    const text = `SELECT E'a'\n'\\'' AS z; CREATE TABLE stray_continued (n int); --'`
    expect(refusalOf(query(text, 'postgres'))).toEqual({ kind: 'continued', position: 13 })
  })

  test('PostgreSQL: a nested comment, a backslash before a closing quote, a stray dollar', () => {
    expect(refusalOf(query(`SELECT 1 /* /* */ ' */ ; ${STRAY}; --' AS n`, 'postgres'))).toEqual({
      kind: 'nested-comment',
      position: 13,
    })
    expect(refusalOf(query(`SELECT 'a\\' ' ; ${STRAY}; --' AS s`, 'postgres'))).toEqual({
      kind: 'backslash',
      position: 10,
    })
    expect(refusalOf(query(`SELECT 1$a$; ${STRAY}; $a$`, 'postgres'))).toEqual({
      kind: 'dollar',
      position: 9,
    })
    expect(refusalOf(query('SELECT $1 AS p', 'postgres'))).toEqual({ kind: 'dollar', position: 8 })
  })

  test('SQLite: no dollar quoting, no escape strings', () => {
    expect(refusalOf(query(`SELECT $$a; ${STRAY}; $$`, 'sqlite'))).toEqual({
      kind: 'parameter',
      position: 9,
      marker: '$a',
    })
    expect(query(`SELECT $$a; ${STRAY}; $$`, 'postgres').ok).toBe(true)
    const escaped = `SELECT e'\\' FROM src; ${STRAY}; --'`
    expect(refusalOf(query(escaped, 'sqlite'))).toEqual({ kind: 'second-statement', position: 21 })
    expect(query(escaped, 'postgres').ok).toBe(true)
  })

  test.each([
    ['SELECT ?', '?', 8],
    ['SELECT ?12', '?12', 8],
    ['SELECT :a', ':a', 8],
    ['SELECT @a', '@a', 8],
    ['SELECT $a', '$a', 8],
  ] as const)('SQLite: a parameter, %p', (text, marker, position) => {
    expect(refusalOf(query(text, 'sqlite'))).toEqual({ kind: 'parameter', position, marker })
  })

  test('SQLite: a parameter in a condition', () => {
    expect(refusalOf(condition('amount > :min_amount', 'sqlite'))).toEqual({
      kind: 'parameter',
      position: 10,
      marker: ':min_amount',
    })
  })

  test.each(BOTH)('conditions: a semicolon, a trailing comment (%s)', (engine) => {
    expect(refusalOf(condition(`price > 0); ${STRAY}; SELECT (1`, engine))).toEqual({
      kind: 'semicolon',
      position: 11,
    })
    expect(refusalOf(condition('deleted_at IS NULL -- live rows', engine))).toEqual({
      kind: 'ends-in-comment',
    })
  })

  test.each(BOTH)(
    'anything left open, a NUL, a separator, a lone carriage return (%s)',
    (engine) => {
      expect(refusalOf(query(`SELECT 'abc`, engine))).toEqual({ kind: 'open', what: 'a string' })
      expect(refusalOf(query('SELECT 1\u0000 AS n', engine))).toEqual({ kind: 'nul', position: 9 })
      expect(refusalOf(query('SELECT 1 AS n', engine))).toEqual({
        kind: 'control',
        position: 9,
        code: '2028',
      })
      expect(refusalOf(query(`SELECT 'a\rb' AS s`, engine))).toEqual({
        kind: 'carriage-return',
        position: 10,
      })
    }
  )
})

describe('configSqlClause', () => {
  test('ends every clause with what to write instead', () => {
    expect(configSqlClause({ kind: 'second-statement', position: 9 })).toBe(
      "holds a second statement after the semicolon at position 9: a view's query is one SELECT, which may end with semicolons and comments, so remove what follows the first statement instead."
    )
    expect(configSqlClause({ kind: 'parameter', position: 42, marker: '?' })).toBe(
      'holds the parameter "?" at position 42: a piece of configuration SQL takes no parameters, so write the value itself instead.'
    )
    expect(configSqlClause({ kind: 'open', what: 'a comment' })).toBe(
      'leaves a comment open at its end: close it instead.'
    )
  })
})
