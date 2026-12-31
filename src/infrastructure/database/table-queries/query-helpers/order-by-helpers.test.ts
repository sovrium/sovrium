/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { buildOrderByClause } from './order-by-helpers'
import type { SQL } from 'drizzle-orm'

/**
 * Render an ORDER BY fragment the way the driver receives it: the statement
 * text, and the values bound beside it.
 */
const renderClause = (
  clause: ReturnType<typeof buildOrderByClause>
): { readonly text: string; readonly params: readonly unknown[] } => {
  const query = new PgDialect().sqlToQuery(clause as SQL)
  return { text: query.sql, params: query.params }
}

/** {@link buildOrderByClause} on PostgreSQL, the engine these cases render for. */
const orderBy = (
  sort?: string,
  app?: Parameters<typeof buildOrderByClause>[1],
  tableName?: string,
  keys: Omit<Parameters<typeof buildOrderByClause>[3], 'dialect'> = {}
) => buildOrderByClause(sort, app, tableName, { dialect: dialectOf('postgres'), ...keys })

const clauseText = (clause: ReturnType<typeof buildOrderByClause>): string =>
  renderClause(clause).text

/**
 * Pins the DEFAULT half of the ORDER BY contract.
 *
 * An unsorted list emitting no clause at all would leave the row sequence to
 * the storage engine: on PostgreSQL an UPDATE writes a new tuple at the end of
 * the heap, so a rewritten row moves to the end of the next read and a paged
 * caller sees it twice or never. The E2E coverage is
 * the API tables records list specs; these cases pin the emitted SQL
 * itself, including the branch no E2E can reach — a `sort` string that parses
 * to nothing.
 */
describe('buildOrderByClause', () => {
  test('a single-select sort binds every option value rather than splicing it in', () => {
    const crafted = ["Owner's pick", "x' THEN 0 END, (SELECT 1) --", "C:\\' OR 1=1 --"]
    const app = {
      tables: [
        { name: 'tasks', fields: [{ name: 'status', type: 'single-select', options: crafted }] },
      ],
    }
    const { text, params } = renderClause(orderBy('status:desc', app, 'tasks'))
    expect(text).toBe(
      ' ORDER BY CASE WHEN "status" = $1 THEN 0 WHEN "status" = $2 THEN 1 WHEN "status" = $3 THEN 2 END DESC NULLS LAST'
    )
    expect(params).toEqual(crafted)
  })

  test('a single-select sort binds the value of an option written with a label', () => {
    const options = [
      { value: 'prospect', label: 'New prospect', color: '#64748B' },
      { value: 'won', label: '$t:stage.won' },
      'lost',
    ]
    const app = {
      tables: [{ name: 'deals', fields: [{ name: 'stage', type: 'single-select', options }] }],
    }
    const { text, params } = renderClause(orderBy('stage:asc', app, 'deals'))
    expect(text).toBe(
      ' ORDER BY CASE WHEN "stage" = $1 THEN 0 WHEN "stage" = $2 THEN 1 WHEN "stage" = $3 THEN 2 END ASC NULLS LAST'
    )
    expect(params).toEqual(['prospect', 'won', 'lost'])
  })

  test('no sort orders by id ascending rather than emitting nothing', () => {
    expect(clauseText(orderBy())).toBe(' ORDER BY "id" ASC')
    expect(clauseText(orderBy(''))).toBe(' ORDER BY "id" ASC')
  })

  test('an explicit sort is emitted verbatim, with no id tie-breaker appended', () => {
    // No tie-breaker, on purpose: appending `id` would change the result of
    // every sorted request that has ties.
    expect(clauseText(orderBy('title:desc'))).toBe(' ORDER BY "title" DESC NULLS LAST')
    expect(clauseText(orderBy('title'))).toBe(' ORDER BY "title" ASC NULLS LAST')
  })

  test('a text field named case-folded sorts by its lower-cased value, others as stored', () => {
    expect(
      clauseText(orderBy('name:asc,since:desc', undefined, undefined, { caseFolded: ['name'] }))
    ).toBe(' ORDER BY lower("name") ASC NULLS LAST, "since" DESC NULLS LAST')
  })

  test('a multi-field sort keeps its declared order', () => {
    expect(clauseText(orderBy('status:asc,title:desc'))).toBe(
      ' ORDER BY "status" ASC NULLS LAST, "title" DESC NULLS LAST'
    )
  })

  test('a sort that parses to no clause falls back to the default order', () => {
    // Not reachable from the records route, which validates first — but the
    // helper must never return to the engine's scan order by any path.
    expect(clauseText(orderBy(','))).toBe(' ORDER BY "id" ASC')
    expect(clauseText(orderBy(':desc'))).toBe(' ORDER BY "id" ASC')
  })
})

/**
 * Pins the COMPOSITE-KEY half of the default clause.
 *
 * A table keyed on its own columns has no `id` column at all — the DDL
 * generator suppresses the automatic one — so a flat ` ORDER BY "id" ASC` would
 * name a column that does not exist. PostgreSQL would answer SQLSTATE `42703`,
 * a 400 blaming the caller for a sort the caller never sent; SQLite would read
 * the unresolvable `"id"` as a string literal and silently succeed unordered.
 * E2E coverage: a tables primarykey spec on both dialects.
 *
 * The key arrives as the FOURTH argument, separate from `app`: `app` also
 * drives single-select option ordering, so reaching the primary key through it
 * would change how an explicit sort is emitted too.
 */
describe('buildOrderByClause default key for a composite primary key', () => {
  const defaultFor = (primaryKey?: {
    readonly type?: string
    readonly fields?: readonly string[]
  }) => clauseText(orderBy(undefined, undefined, 'campaigns', { primaryKey }))

  test('orders by the composite key when the table has no id column', () => {
    expect(defaultFor({ type: 'composite', fields: ['campaign_no'] })).toBe(
      ' ORDER BY "campaign_no" ASC'
    )
  })

  test('emits every composite field, so the default order is total', () => {
    // A composite key is unique across its whole tuple; ordering by only the
    // first field would leave ties, which is the non-determinism the default
    // clause exists to remove.
    expect(defaultFor({ type: 'composite', fields: ['tenant_id', 'user_id'] })).toBe(
      ' ORDER BY "tenant_id" ASC, "user_id" ASC'
    )
  })

  test('an unparseable sort on a composite-key table lands on the composite order', () => {
    const primaryKey = { type: 'composite', fields: ['campaign_no'] }
    expect(clauseText(orderBy(',', undefined, 'campaigns', { primaryKey }))).toBe(
      ' ORDER BY "campaign_no" ASC'
    )
  })

  test('an explicit sort is untouched by the primary key', () => {
    const primaryKey = { type: 'composite', fields: ['campaign_no'] }
    expect(clauseText(orderBy('title:desc', undefined, 'campaigns', { primaryKey }))).toBe(
      ' ORDER BY "title" DESC NULLS LAST'
    )
  })

  test.each([
    ['no primary key supplied', undefined],
    ['auto-increment', { type: 'auto-increment', field: 'id' }],
    ['uuid', { type: 'uuid', field: 'id' }],
    ['text', { type: 'text', field: 'id' }],
    ['composite naming id itself', { type: 'composite', fields: ['id'] }],
    ['composite with an empty field list', { type: 'composite', fields: [] }],
  ])('%s keeps the id column, so the clause is byte-identical', (_label, primaryKey) => {
    expect(defaultFor(primaryKey)).toBe(' ORDER BY "id" ASC')
  })

  test('a key field that is not a safe identifier never reaches the statement', () => {
    // The clause is interpolated as a raw string, so an unusable config value
    // degrades to `id` rather than being emitted (standing rule S3).
    expect(
      defaultFor({ type: 'composite', fields: ['campaign_no', 'evil"; DROP TABLE x --'] })
    ).toBe(' ORDER BY "id" ASC')
  })
})

describe('buildOrderByClause on a translatable field', () => {
  const translated = { caseFolded: [{ field: 'title', language: 'fr' }] }

  test('sorts by one language, spelled as PostgreSQL reads it', () => {
    expect(
      clauseText(
        buildOrderByClause('title:asc', undefined, undefined, {
          dialect: dialectOf('postgres'),
          ...translated,
        })
      )
    ).toBe(` ORDER BY lower(("title"->>'fr')) ASC NULLS LAST`)
  })

  test('sorts by one language, spelled as SQLite reads it', () => {
    const clause = buildOrderByClause('title:desc', undefined, undefined, {
      dialect: dialectOf('sqlite'),
      ...translated,
    })
    expect(new SQLiteDialect().sqlToQuery(clause as SQL).sql).toBe(
      ` ORDER BY lower(json_extract("title", '$."fr"')) DESC NULLS LAST`
    )
  })
})
