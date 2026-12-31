/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The PostgreSQL writer of a table source: every statement the
 * engine sends an outside PostgreSQL database, built with Drizzle's `sql`
 * template and rendered by its PostgreSQL dialect into text and parameters.
 *
 * Every schema, table and column name comes from the decoded config (already
 * held to the plain-name pattern) and passes through `sql.identifier`; every
 * value is a parameter. Nothing a caller sends becomes SQL text: her filter and
 * sort name declared fields, which this module maps to their columns, and an
 * operator it does not know is refused rather than guessed.
 */

import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { UncompilableFilterOperatorError } from '@/domain/errors/uncompilable-filter-operator-error'
import { outsideColumnOf, outsideTableParts } from '@/domain/models/app/tables/source-service'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/query-filter'
import type {
  AuthorisedQuery,
  AuthorisedSort,
  SourcedTableRef,
} from '@/application/ports/repositories/tables/table-source'

/** One statement, ready for Bun's client: its text and its bound values. */
export interface Statement {
  readonly text: string
  readonly params: readonly unknown[]
}

const dialect = new PgDialect()

const render = (query: SQL): Statement => {
  const { sql: text, params } = dialect.sqlToQuery(query)
  return { text, params }
}

/** The outside table, schema-qualified when declared so. */
const tableName = (table: SourcedTableRef): SQL => {
  const { schema, table: name } = outsideTableParts(table.source)
  return schema === undefined
    ? sql`${sql.identifier(name)}`
    : sql`${sql.identifier(schema)}.${sql.identifier(name)}`
}

const primaryKey = (table: SourcedTableRef): SQL => sql`${sql.identifier(table.source.primaryKey)}`

/** The column a field (or `id`, the primary key) reads. */
const columnOf = (table: SourcedTableRef, field: string): SQL => {
  if (field === 'id') return primaryKey(table)
  if (!table.fields.some((declared) => declared.name === field)) {
    throw new UncompilableFilterOperatorError(`field "${field}" is not declared`, 'field', field)
  }
  return sql`${sql.identifier(outsideColumnOf(table.source, field))}`
}

const COMPARISONS: Readonly<Record<string, string>> = {
  equals: '=',
  eq: '=',
  notEquals: '<>',
  neq: '<>',
  greaterThan: '>',
  gt: '>',
  lessThan: '<',
  lt: '<',
  greaterThanOrEqual: '>=',
  gte: '>=',
  lessThanOrEqual: '<=',
  lte: '<=',
}

/** A LIKE pattern with the caller's own wildcards escaped. */
const likePattern = (operator: string, value: unknown): string => {
  const escaped = String(value).replace(/[\\%_]/g, (character) => `\\${character}`)
  if (operator === 'startsWith') return `${escaped}%`
  if (operator === 'endsWith') return `%${escaped}`
  return `%${escaped}%`
}

const membersOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

const setCondition = (column: SQL, operator: string, value: unknown): SQL => {
  const members = membersOf(value)
  const bound = sql.join(
    members.map((member) => sql`${member}`),
    sql`, `
  )
  if (operator === 'in') return members.length === 0 ? sql`FALSE` : sql`${column} IN (${bound})`
  return members.length === 0
    ? sql`${column} IS NOT NULL`
    : sql`(${column} IS NOT NULL AND ${column} NOT IN (${bound}))`
}

const valuelessCondition = (column: SQL, operator: string): SQL | undefined => {
  if (operator === 'isNull') return sql`${column} IS NULL`
  if (operator === 'isNotNull') return sql`${column} IS NOT NULL`
  if (operator === 'isEmpty') return sql`(${column} IS NULL OR CAST(${column} AS TEXT) = '')`
  if (operator === 'isNotEmpty')
    return sql`(${column} IS NOT NULL AND CAST(${column} AS TEXT) <> '')`
  if (operator === 'isTrue') return sql`${column} = TRUE`
  if (operator === 'isFalse') return sql`${column} = FALSE`
  return undefined
}

const textCondition = (column: SQL, operator: string, value: unknown): SQL | undefined => {
  if (operator === 'notContains') {
    return sql`(${column} IS NULL OR lower(CAST(${column} AS TEXT)) NOT LIKE lower(${likePattern('contains', value)}))`
  }
  if (operator !== 'contains' && operator !== 'startsWith' && operator !== 'endsWith') {
    return undefined
  }
  return sql`lower(CAST(${column} AS TEXT)) LIKE lower(${likePattern(operator, value)})`
}

const leafCondition = (
  table: SourcedTableRef,
  leaf: { readonly field: string; readonly operator: string; readonly value: unknown }
): SQL => {
  const column = columnOf(table, leaf.field)
  const { operator, value } = leaf
  if (operator === 'in' || operator === 'notIn') return setCondition(column, operator, value)
  // A person's own rows, her address matched without regard to capitals: an
  // index on `lower(column)` serves it.
  if (operator === 'equalsIgnoringCase') return sql`lower(${column}) = lower(${value})`
  const condition = valuelessCondition(column, operator) ?? textCondition(column, operator, value)
  if (condition !== undefined) return condition
  const comparison = COMPARISONS[operator]
  if (comparison === undefined) {
    throw new UncompilableFilterOperatorError(
      `filter operator "${operator}" cannot be compiled into SQL`,
      operator,
      leaf.field
    )
  }
  // sql-literal: keyword -- `comparison` comes from the closed COMPARISONS map
  return sql`${column} ${sql.raw(comparison)} ${value}`
}

/** The filter tree as a `WHERE` condition, values bound. */
export const whereCondition = (table: SourcedTableRef, node: QueryFilterNode): SQL => {
  if ('and' in node) {
    return node.and.length === 0
      ? sql`TRUE`
      : sql`(${sql.join(
          node.and.map((child) => whereCondition(table, child)),
          sql` AND `
        )})`
  }
  if ('or' in node) {
    return node.or.length === 0
      ? sql`FALSE`
      : sql`(${sql.join(
          node.or.map((child) => whereCondition(table, child)),
          sql` OR `
        )})`
  }
  return leafCondition(table, node)
}

const whereClause = (table: SourcedTableRef, filter: QueryFilterNode | undefined): SQL =>
  filter === undefined ? sql`` : sql` WHERE ${whereCondition(table, filter)}`

const andRecord = (
  table: SourcedTableRef,
  filter: QueryFilterNode | undefined,
  recordId: string
): QueryFilterNode => ({
  and: [
    { field: 'id', operator: 'equals', value: recordId },
    ...(filter === undefined ? [] : [filter]),
  ],
})

/** The select list: the primary key first, then each projected field's column. */
const selectList = (table: SourcedTableRef, projection: readonly string[]): SQL =>
  sql.join([primaryKey(table), ...projection.map((field) => columnOf(table, field))], sql`, `)

const orderBy = (table: SourcedTableRef, sort: readonly AuthorisedSort[]): SQL => {
  const keys = sort.map((key) =>
    key.direction === 'desc'
      ? sql`${columnOf(table, key.field)} DESC NULLS LAST`
      : sql`${columnOf(table, key.field)} ASC NULLS LAST`
  )
  // The primary key last, so a page is stable whatever the sort.
  return sql` ORDER BY ${sql.join([...keys, sql`${primaryKey(table)} ASC`], sql`, `)}`
}

/** A row larger than this is refused by the database before it is sent. */
const MAX_ROW_BYTES = 1024 * 1024

/** A page larger than this is refused by the database before its next row is sent. */
const MAX_PAGE_BYTES = 64 * 1024 * 1024

/**
 * The text the database is made to fail on when a row or the page is over its
 * bound: a cast of it to `integer` fails with SQLSTATE 22P02, read back as
 * `over limit` (`sql-source-failure.ts`). Never a value of the caller's.
 */
export const OVER_LIMIT_SENTINEL = 'sovrium-row-over-limit:'

/** The columns a read selects: the primary key first, then each projected field's. */
const readColumns = (table: SourcedTableRef, projection: readonly string[]): readonly SQL[] => [
  primaryKey(table),
  ...projection.map((field) => columnOf(table, field)),
]

/** Each read column under its position's name (`c0`, `c1`, …), and the row's size as text. */
const sizedSelectList = (columns: readonly SQL[]): SQL =>
  sql.join(
    [
      ...columns.map((column, index) => sql`${column} AS ${sql.identifier(`c${String(index)}`)}`),
      sql`(${sql.join(
        columns.map((column) => sql`coalesce(octet_length(CAST(${column} AS text)), 0)::bigint`),
        sql` + `
      )}) AS sovrium_size`,
    ],
    sql`, `
  )

/**
 * `inner` (which selects {@link sizedSelectList}), read so that no row over
 * 1 MiB and no page over 64 MiB ever leaves the database: each row's size and
 * the page's running total are compared before the row is sent, and the first
 * row past a bound fails the statement on a cast of the sentinel. Without an
 * outer `ORDER BY` the rows keep the inner order.
 */
const bounded = (inner: SQL, count: number): SQL => {
  const columns = sql.join(
    Array.from({ length: count }, (_, index) => sql.identifier(`c${String(index)}`)),
    sql`, `
  )
  return sql`SELECT ${columns} FROM (SELECT sovrium_page.*, sum(sovrium_page.sovrium_size) OVER (ROWS UNBOUNDED PRECEDING) AS sovrium_total FROM (${inner}) AS sovrium_page) AS sovrium_sized WHERE (CASE WHEN sovrium_size > ${MAX_ROW_BYTES} OR sovrium_total > ${MAX_PAGE_BYTES} THEN CAST(${OVER_LIMIT_SENTINEL} || sovrium_size AS integer) ELSE 0 END) = 0`
}

/**
 * The page of a list, one row more than asked is never read: `LIMIT` bounds the
 * database, and {@link bounded} the bytes it sends.
 */
export const listStatement = (query: AuthorisedQuery<'list'>): Statement => {
  const columns = readColumns(query.table, query.projection)
  return render(
    bounded(
      sql`SELECT ${sizedSelectList(columns)} FROM ${tableName(query.table)}${whereClause(query.table, query.filter)}${orderBy(query.table, query.sort)} LIMIT ${query.limit} OFFSET ${query.offset}`,
      columns.length
    )
  )
}

/** How many rows the list reaches in all. */
export const countStatement = (query: AuthorisedQuery<'list'>): Statement =>
  render(
    sql`SELECT count(*) FROM ${tableName(query.table)}${whereClause(query.table, query.filter)}`
  )

/** One row by its primary key, inside the query's filter, refused by the database when over 1 MiB. */
export const getStatement = (query: AuthorisedQuery<'get'>): Statement => {
  const columns = readColumns(query.table, query.projection)
  return render(
    bounded(
      sql`SELECT ${sizedSelectList(columns)} FROM ${tableName(query.table)}${whereClause(query.table, andRecord(query.table, query.filter, query.recordId))} LIMIT 1`,
      columns.length
    )
  )
}

const assignments = (table: SourcedTableRef, values: Readonly<Record<string, unknown>>): SQL =>
  sql.join(
    Object.entries(values).map(([field, value]) => sql`${columnOf(table, field)} = ${value}`),
    sql`, `
  )

/** An update of one row inside the query's filter, answering the row as written. */
export const updateStatement = (query: AuthorisedQuery<'update'>): Statement =>
  render(
    sql`UPDATE ${tableName(query.table)} SET ${assignments(query.table, query.values)}${whereClause(query.table, andRecord(query.table, query.filter, query.recordId))} RETURNING ${selectList(query.table, query.projection)}`
  )

/** A delete of one row inside the query's filter, answering its key. */
export const deleteStatement = (query: AuthorisedQuery<'delete'>): Statement =>
  render(
    sql`DELETE FROM ${tableName(query.table)}${whereClause(query.table, andRecord(query.table, query.filter, query.recordId))} RETURNING ${primaryKey(query.table)}`
  )

/** An insert of one row, answering it as the caller may read it. */
export const insertStatement = (query: AuthorisedQuery<'create'>): Statement => {
  const entries = Object.entries(query.values)
  const columns = sql.join(
    entries.map(([field]) => columnOf(query.table, field)),
    sql`, `
  )
  const values = sql.join(
    entries.map(([, value]) => sql`${value}`),
    sql`, `
  )
  return render(
    sql`INSERT INTO ${tableName(query.table)} (${columns}) VALUES (${values}) RETURNING ${selectList(query.table, query.projection)}`
  )
}

/** The columns of the outside table, as the information schema lists them. */
export const columnsStatement = (table: SourcedTableRef): Statement => {
  const { schema, table: name } = outsideTableParts(table.source)
  return render(
    schema === undefined
      ? sql`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ${name}`
      : sql`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = ${schema} AND table_name = ${name}`
  )
}
