/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records an import's rows could be, read in ONE statement: those whose
 * value of every key is among the ones the file gives, at most a few for each
 * combination of values, with how many records share it.
 *
 * The rules that keep a record from the reader are applied before anything is
 * counted, so a hidden record is neither returned nor counted.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  PER_VALUE_RANK_COLUMN,
  PER_VALUE_TOTAL_COLUMN,
} from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { INTRINSIC_DELETED_AT_COLUMN } from '@/domain/models/app/tables/system-fields'
import { labelTextSqlOn } from '@/infrastructure/database/sql/translatable-value-sql'
import { buildUserFilterConditions } from '@/infrastructure/database/table-queries/query-helpers/aggregation-helpers'
import type {
  ImportMatchKey,
  ImportMatchRepository,
} from '@/application/ports/repositories/tables/import-match-repository'
import type { NameFold } from '@/domain/models/app/tables/name-fold-service'
import type { TenantDialect } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { SQL } from 'drizzle-orm'
import type { Context } from 'effect'

/**
 * The columns the statement adds: the value read of each key, and beside a
 * folded one the text it was read from.
 */
export const MATCH_KEY_PREFIX = '__sovrium_key_'

export type ImportMatchInput = Parameters<
  Context.Service.Shape<typeof ImportMatchRepository>['recordsHolding']
>[0]

/** `text` with each character of `fold` replaced, one call per character. */
const replacing = (text: SQL, fold: NameFold): SQL =>
  fold.reduce((read, [from, to]) => sql`replace(${read}, ${from}, ${to})`, text)

const isAscii = ([from]: readonly [string, string]): boolean => /^[\t-~]$/.test(from)

/**
 * A text as the fold reads it. PostgreSQL replaces the characters in one
 * `translate`, which deletes a character left without a counterpart, so the
 * ones that become nothing come last. SQLite replaces them one call at a time,
 * the letters with a mark only in a text that holds one.
 */
const foldedSql = (dialect: TenantDialect, text: SQL, fold: NameFold): SQL => {
  const single = [
    ...fold.filter(([, to]) => to.length === 1),
    ...fold.filter(([, to]) => to === ''),
  ]
  const from = single.map(([character]) => character).join('')
  const to = single.map(([, character]) => character).join('')
  const ascii = replacing(sql`lower(${text})`, fold.filter(isAscii))
  const marked = replacing(
    ascii,
    fold.filter((entry) => !isAscii(entry))
  )
  return dialect.sql.byEngine({
    postgres: sql`translate(${replacing(
      sql`lower(${text} COLLATE "C")`,
      fold.filter(([, each]) => each.length > 1)
    )}, ${from}::text, ${to}::text)`,
    sqlite: sql`CASE WHEN ${text} GLOB ${'*[^\u0001-~]*'} THEN ${marked} ELSE ${ascii} END`,
  })
}

const asText = (dialect: TenantDialect, field: string): SQL => {
  const column = sql.identifier(sanitizeTableName(field))
  return dialect.sql.byEngine({
    postgres: sql`CAST(${column} AS text)`,
    sqlite: sql`CAST(${column} AS TEXT)`,
  })
}

/** The text a key reads of a row, as stored. */
const storedTextSql = (dialect: TenantDialect, key: ImportMatchKey): SQL => {
  const texts = key.fields.map((field) =>
    labelTextSqlOn(dialect.kind, field, key.languages, asText(dialect, field))
  )
  return texts.length === 1
    ? texts[0]!
    : sql`COALESCE(${sql.join(
        texts.map((each) => sql`NULLIF(${each}, '')`),
        sql`, `
      )})`
}

/** What a key reads of a row. */
const valueSql = (dialect: TenantDialect, key: ImportMatchKey): SQL => {
  const [first = ''] = key.fields
  if (key.reads === 'number' || key.reads === 'day') {
    return sql`${sql.identifier(sanitizeTableName(first))}`
  }
  const text = storedTextSql(dialect, key)
  return key.fold === undefined ? text : foldedSql(dialect, text, key.fold)
}

/** Whether a key's value is among those the file gives, the set bound as one parameter. */
const amongGiven = (dialect: TenantDialect, key: ImportMatchKey, value: SQL): SQL => {
  if (key.reads === 'text' || key.reads === 'key') {
    return dialect.sql.isInValueSet(value, key.values)
  }
  const given = JSON.stringify(key.reads === 'number' ? key.values.map(Number) : key.values)
  const listed = sql`SELECT jsonb_array_elements_text(${given}::text::jsonb)`
  return dialect.sql.byEngine({
    postgres:
      key.reads === 'number'
        ? sql`${value} IN (SELECT held::numeric FROM (${listed} AS held) AS given)`
        : sql`${value} IN (SELECT held::date FROM (${listed} AS held) AS given)`,
    sqlite: sql`${value} IN (SELECT value FROM json_each(${given}))`,
  })
}

/**
 * The statement reading at most `perValue` records for each combination of
 * values. A fold reads as one some texts that are not the same name (`Branch
 * 1.5` and `Branch 15`), so the records of a folded key are counted by the text
 * they hold: the reader tells the names apart, and adds up those of one name.
 */
export const importMatchQuery = (
  dialect: TenantDialect,
  relation: Readonly<SQL>,
  input: ImportMatchInput
): SQL => {
  const names = input.keys.map((_, index) => sql.identifier(`${MATCH_KEY_PREFIX}${index}`))
  const folded = input.keys.flatMap((key, index) =>
    key.fold === undefined
      ? []
      : [{ key, name: sql.identifier(`${MATCH_KEY_PREFIX}${index}_text`) }]
  )
  const comma = sql`, `
  const read = [
    ...input.keys.map((key, index) => sql`${valueSql(dialect, key)} AS ${names[index]!}`),
    ...folded.map(({ key, name }) => sql`${storedTextSql(dialect, key)} AS ${name}`),
  ]
  const rules = [
    sql`${sql.identifier(INTRINSIC_DELETED_AT_COLUMN)} IS NULL`,
    ...buildUserFilterConditions(dialect, { and: input.rules }),
  ]
  const held = sql`SELECT *, ${sql.join(read, comma)} FROM ${relation} WHERE ${sql.join(rules, sql` AND `)}`
  const given = input.keys.map((key, index) => amongGiven(dialect, key, sql`${names[index]!}`))
  const window = sql`PARTITION BY ${sql.join([...names, ...folded.map(({ name }) => name)], comma)}`
  const rank = sql.identifier(PER_VALUE_RANK_COLUMN)
  const total = sql.identifier(PER_VALUE_TOTAL_COLUMN)
  const ranked = sql`SELECT *, ROW_NUMBER() OVER (${window} ORDER BY id) AS ${rank}, COUNT(*) OVER (${window}) AS ${total} FROM (${held}) AS held WHERE ${sql.join(given, sql` AND `)}`
  return sql`SELECT * FROM (${ranked}) AS ranked WHERE ${rank} <= ${input.perValue} ORDER BY id`
}
