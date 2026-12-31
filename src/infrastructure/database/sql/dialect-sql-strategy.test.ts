/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The strategy emits exactly what the per-call helpers emit for the same
 * engine: it binds the dialect once, it does not spell any SQL of its own.
 */

import { afterAll, describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { formClocks } from '../drizzle/schema/form-clocks'
import { nowSqlLiteral } from './dialect-ddl'
import { authTableRefOn, systemTableRefOn } from './dialect-sql'
import { dialectSqlStrategyFor } from './dialect-sql-strategy'
import { bindJsonbOn } from './sql-utils'
import { isInValueSetOn } from './value-set-membership'

const previousUrl = process.env['DATABASE_URL']

afterAll(() => {
  if (previousUrl === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = previousUrl
})

const chunks = (fragment: SQL): string => JSON.stringify(fragment.queryChunks)

const ENGINES = { postgres: new PgDialect(), sqlite: new SQLiteDialect() } as const

const column = sql.raw('created_at')

describe.each([
  ['postgres', 'postgres://nobody@127.0.0.1:1/never'],
  ['sqlite', ':memory:'],
] as const)('dialectSqlStrategyFor(%s)', (kind, url) => {
  test('matches the per-call helpers on the same engine', () => {
    process.env['DATABASE_URL'] = url
    const strategy = dialectSqlStrategyFor(kind)
    expect(chunks(strategy.nowExpr())).toBe(chunks(sql.raw(nowSqlLiteral(kind))))
    expect(chunks(strategy.authTableRef('user'))).toBe(chunks(authTableRefOn(kind, 'user')))
    expect(chunks(strategy.systemTableRef('runs'))).toBe(chunks(systemTableRefOn(kind, 'runs')))
    expect(chunks(strategy.bindJsonb({ a: [1, 'b'] }))).toBe(
      chunks(bindJsonbOn(kind, { a: [1, 'b'] }))
    )
    expect(chunks(strategy.isInValueSet(column, ['a', 'b']))).toBe(
      chunks(isInValueSetOn(kind, column, ['a', 'b']))
    )
  })

  test('casts an aggregate to a number the way the engine spells it', () => {
    const strategy = dialectSqlStrategyFor(kind)
    const rendered = (fragment: SQL) => ENGINES[kind].sqlToQuery(fragment).sql
    expect(rendered(strategy.castToInt(sql`COUNT(*)`))).toBe(
      kind === 'sqlite' ? 'CAST((COUNT(*)) AS INTEGER)' : '(COUNT(*))::int'
    )
    expect(rendered(strategy.castToFloat(sql`AVG("price")`))).toBe(
      kind === 'sqlite' ? 'CAST((AVG("price")) AS REAL)' : '(AVG("price"))::float'
    )
  })

  test('is one shared object per engine', () => {
    expect(dialectSqlStrategyFor(kind)).toBe(dialectSqlStrategyFor(kind))
  })

  test('stamps and binds an instant the way the timestamp column stores it', () => {
    const strategy = dialectSqlStrategyFor(kind)
    const query = (fragment: SQL) => ENGINES[kind].sqlToQuery(fragment)
    const at = new Date('2026-03-04T05:06:07.890Z')
    expect(query(strategy.bindInstant(at)).params).toEqual(
      kind === 'sqlite' ? [at.getTime()] : [at]
    )
    expect(query(strategy.bindInstantIso(at))).toEqual({
      sql: kind === 'sqlite' ? '?' : '$1',
      params: [kind === 'sqlite' ? at.getTime() : '2026-03-04T05:06:07.890Z'],
    })
    const before = Date.now()
    const now = query(strategy.nowTimestamp())
    if (kind === 'sqlite') {
      expect(now.sql).toBe('?')
      expect(now.params[0]).toBeGreaterThanOrEqual(before)
    } else {
      expect(now).toMatchObject({ sql: 'now()', params: [] })
    }
  })

  test('binds JSON once: cast to jsonb on PostgreSQL, the value itself for a SQLite column', () => {
    const strategy = dialectSqlStrategyFor(kind)
    const query = (fragment: SQL) => ENGINES[kind].sqlToQuery(fragment)
    const json = '{"a":[1,"b"]}'
    expect(query(strategy.bindJsonText(json))).toMatchObject({
      sql: kind === 'sqlite' ? '?' : '$1::text::jsonb',
      params: [json],
    })
    const value = { a: [1, 'b'] }
    const written = strategy.jsonColumnValue(value)
    if (kind === 'sqlite') expect(written).toBe(value)
    else expect(chunks(written as SQL)).toBe(chunks(strategy.bindJsonText(json)))
    expect(strategy.jsonColumnValue(null)).toEqual(
      kind === 'sqlite' ? null : strategy.bindJsonText('null')
    )
  })

  test('reads the text at a JSON key path, refusing a key that is not an identifier', () => {
    const strategy = dialectSqlStrategyFor(kind)
    const rendered = (fragment: SQL) => ENGINES[kind].sqlToQuery(fragment).sql
    const data = sql.raw('trigger_data')
    expect(rendered(strategy.jsonTextAt(data, ['submissionId']))).toBe(
      kind === 'sqlite'
        ? `CAST(json_extract(trigger_data, '$.submissionId') AS TEXT)`
        : `(trigger_data ->> 'submissionId')`
    )
    expect(rendered(strategy.jsonTextAt(data, ['record', 'id']))).toBe(
      kind === 'sqlite'
        ? `CAST(json_extract(trigger_data, '$.record.id') AS TEXT)`
        : `(trigger_data -> 'record' ->> 'id')`
    )
    expect(() => strategy.jsonTextAt(data, ["id') OR 1=1 --"])).toThrow(/plain identifier/)
  })

  test('names a unique key the organisation joins the way the engine declares it', () => {
    const strategy = dialectSqlStrategyFor(kind)
    const [key, organization] = strategy.organizationKeyTarget(
      [formClocks.formName],
      formClocks.organizationId
    )
    expect(key).toBe(formClocks.formName)
    if (kind === 'postgres') expect(organization).toBe(formClocks.organizationId)
    else {
      expect(ENGINES.sqlite.sqlToQuery(sql`${organization}`).sql).toBe(
        `coalesce("organization_id", '')`
      )
    }
  })

  test("chooses the engine's own answer: its table mirror, its writer model, its spelling", () => {
    const strategy = dialectSqlStrategyFor(kind)
    const pg = { _: { columns: { id: { _: { data: 'x' } } } }, engine: 'postgres' }
    const twin = { _: { columns: { id: { _: { data: 'y' } } } }, engine: 'sqlite' }
    expect(strategy.schemaTable(pg, twin).engine).toBe(kind)
    expect(strategy.singleWriter).toBe(kind === 'sqlite')
    expect(strategy.byEngine({ postgres: 'pg', sqlite: 'lite' })).toBe(
      kind === 'sqlite' ? 'lite' : 'pg'
    )
  })
})
