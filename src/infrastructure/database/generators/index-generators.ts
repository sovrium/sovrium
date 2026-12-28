/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { wordSearchFields } from '@/domain/models/app/tables/word-search-service'
import {
  pgWordSearchIndexName,
  pgWordSearchVectorExpression,
} from '@/infrastructure/database/schema/word-search-ddl'
import {
  isLiveUniqueField,
  isRelationshipField,
  isSingleUser,
  LIVE_ROWS_PREDICATE,
  liveUniqueIndexNameOf,
  relationshipFieldCreatesForeignKey,
} from '../sql/sql-generators'
import { generateLanguageUniqueIndexes } from '../sql/sql-language-unique-indexes'
import { holdsOrganizationColumn } from '../sql/sql-organization-column'
import { liveUniqueKey, organizationKeyOf, uniqueIndexesOf } from '../sql/sql-unique-indexes'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The table reference used in a `CREATE INDEX ... ON <ref>` statement.
 *
 * PostgreSQL qualifies the table with the `public` schema; SQLite has no
 * schemas, so the bare table name is used.
 */
const indexTableRef = (sanitized: string, dialect: DatabaseDialect): string =>
  dialect === 'sqlite' ? sanitized : `public.${sanitized}`

/**
 * Generate unique indexes for autonumber fields
 */
const generateAutonumberIndexes = (table: Table, dialect: DatabaseDialect): readonly string[] => {
  const sanitized = sanitizeTableName(table.name)
  const tableRef = indexTableRef(sanitized, dialect)
  return table.fields
    .filter((field) => field.type === 'autonumber')
    .map((field) => {
      const indexName = `idx_${sanitized}_${field.name}_unique`
      return `CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON ${tableRef} (${quoteSqlIdentifier(field.name)})`
    })
}

/**
 * The live-rows unique index of each `unique` field (but the single-field primary
 * key): `<table>_<field>_key … WHERE deleted_at IS NULL`, on both engines, so a
 * value held only by a record in the trash can be used again.
 *
 * @public
 */
export const generateLiveUniqueIndexes = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  const tableRef = indexTableRef(sanitizeTableName(table.name), dialect)
  return table.fields
    .filter(isLiveUniqueField(table))
    .map(
      (field) =>
        `CREATE UNIQUE INDEX IF NOT EXISTS ${liveUniqueIndexNameOf(table, table.name, field.name)} ON ${tableRef} (${liveUniqueKey(table, field.name)}) WHERE ${LIVE_ROWS_PREDICATE}`
    )
}

/**
 * Generate exclusion constraints for geolocation fields with unique constraint
 * NOTE: POINT type doesn't support btree UNIQUE constraints or GiST UNIQUE indexes
 * PostgreSQL requires EXCLUDE USING gist for uniqueness on geometric types using ~= operator
 */
const generateGeolocationConstraints = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  // `EXCLUDE USING gist` is a PostgreSQL-only constraint; SQLite has neither
  // GiST nor exclusion constraints, so geolocation uniqueness degrades there.
  if (dialect === 'sqlite') return []
  const sanitized = sanitizeTableName(table.name)
  return table.fields
    .filter(
      (field): field is Fields[number] & { type: 'geolocation'; unique: true } =>
        field.type === 'geolocation' && 'unique' in field && !!field.unique
    )
    .map((field) => {
      // Use PostgreSQL naming convention: {table}_{column}_key (matches constraint naming)
      const constraintName = `${sanitized}_${field.name}_key`
      return `ALTER TABLE public.${sanitized} ADD CONSTRAINT ${constraintName} EXCLUDE USING gist (${quoteSqlIdentifier(field.name)} WITH ~=)`
    })
}

/**
 * Generate full-text search GIN indexes for rich-text fields.
 *
 * The `to_tsvector` GIN index is PostgreSQL-only — full-text search degrades
 * to `501 requires-postgres` on SQLite (plan decision §4), so no FTS index is
 * emitted there.
 */
const generateFullTextSearchIndexes = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  if (dialect === 'sqlite') return []
  const sanitized = sanitizeTableName(table.name)
  return table.fields
    .filter(
      (field): field is Fields[number] & { type: 'rich-text'; fullTextSearch: true } =>
        field.type === 'rich-text' && 'fullTextSearch' in field && !!field.fullTextSearch
    )
    .map((field) => {
      const indexName = `idx_${sanitized}_${field.name}_fulltext`
      return `CREATE INDEX IF NOT EXISTS ${indexName} ON public.${sanitized} USING gin (to_tsvector('english'::regconfig, ${quoteSqlIdentifier(field.name)}))`
    })
}

/**
 * The GIN expression index of each `long-text` field declared `fullTextSearch`
 * (PostgreSQL), over the word-search expression the records query repeats byte
 * for byte (`schema/word-search-ddl.ts`). SQLite needs none: the full-text
 * mirror `fts__<table>` already holds every long-text column.
 */
const generateWordSearchIndexes = (table: Table, dialect: DatabaseDialect): readonly string[] => {
  if (dialect === 'sqlite') return []
  const sanitized = sanitizeTableName(table.name)
  return wordSearchFields(table).map(
    (field) =>
      `CREATE INDEX IF NOT EXISTS ${pgWordSearchIndexName(sanitized, field)} ON public.${sanitized} USING gin (${pgWordSearchVectorExpression(field)})`
  )
}

/**
 * `DROP INDEX IF EXISTS` for the word-search index of every `long-text` field
 * NOT declared `fullTextSearch` (PostgreSQL), so removing the flag removes its
 * index. Keyed on the current config rather than the stored one, so an index
 * left behind by any earlier boot is collected too; a no-op where none exists.
 */
export const generateWordSearchIndexDrops = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  if (dialect === 'sqlite') return []
  const sanitized = sanitizeTableName(table.name)
  const declared = new Set(wordSearchFields(table))
  return table.fields
    .filter((field) => field.type === 'long-text' && !declared.has(field.name))
    .map((field) => `DROP INDEX IF EXISTS ${pgWordSearchIndexName(sanitized, field.name)}`)
}

/**
 * The unique index each `unique` rule of the table becomes, but a plain
 * one-field rule (that is the field's own `unique`): under the rule's name, over
 * its fields, with the live-rows condition and its own `where` (see
 * `applySchemaDefaults`). Plain b-tree indexes on a column list, portable across
 * both dialects; only the table reference is schema-qualified on Postgres.
 */
const generateUniqueRuleIndexes = (table: Table, dialect: DatabaseDialect): readonly string[] => {
  const tableRef = indexTableRef(sanitizeTableName(table.name), dialect)
  return uniqueIndexesOf(table).map((index) => {
    const fields = [...index.fields, ...organizationKeyOf(table, index.across === true)].join(', ')
    const whereClause = index.where === undefined ? '' : ` WHERE ${index.where}`
    return `CREATE UNIQUE INDEX IF NOT EXISTS ${index.name} ON ${tableRef} (${fields})${whereClause}`
  })
}

/**
 * Generate index for intrinsic deleted_at column (soft-delete optimization)
 * This index improves performance for common soft-delete queries:
 * - WHERE deleted_at IS NULL (active records)
 * - WHERE deleted_at IS NOT NULL (deleted records)
 */
const generateDeletedAtIndex = (table: Table, dialect: DatabaseDialect): readonly string[] => {
  const sanitized = sanitizeTableName(table.name)
  const indexName = `idx_${sanitized}_deleted_at`
  return dialect === 'sqlite'
    ? [`CREATE INDEX IF NOT EXISTS ${indexName} ON ${sanitized} (deleted_at)`]
    : [`CREATE INDEX IF NOT EXISTS ${indexName} ON public.${sanitized} USING btree (deleted_at)`]
}

/**
 * The index of the organisation each record of a customer table belongs to:
 * every read and write of such a table names one, so without it each would read
 * the records of every customer.
 */
const generateOrganizationIndex = (table: Table, dialect: DatabaseDialect): readonly string[] => {
  if (!holdsOrganizationColumn(table)) return []
  const sanitized = sanitizeTableName(table.name)
  return [
    `CREATE INDEX IF NOT EXISTS idx_${sanitized}_${ORGANIZATION_COLUMN} ON ${indexTableRef(sanitized, dialect)} (${ORGANIZATION_COLUMN})`,
  ]
}

/**
 * Generate indexes for foreign key columns (relationship and user fields)
 * Foreign key columns benefit from indexes for JOIN operations and referential integrity checks
 * This improves query performance when filtering or joining on relationships
 */
const generateForeignKeyIndexes = (table: Table, dialect: DatabaseDialect): readonly string[] => {
  const sanitized = sanitizeTableName(table.name)
  const sqlite = dialect === 'sqlite'
  const fkIndexSql = (fieldName: string): string => {
    const indexName = `idx_${sanitized}_${fieldName}_fk`
    return sqlite
      ? `CREATE INDEX IF NOT EXISTS ${indexName} ON ${sanitized} (${quoteSqlIdentifier(fieldName)})`
      : `CREATE INDEX IF NOT EXISTS ${indexName} ON public.${sanitized} USING btree (${quoteSqlIdentifier(fieldName)})`
  }
  const relationshipIndexes = table.fields
    .filter(isRelationshipField)
    // Only many-to-one relationships place a FK on this table; index only those.
    .filter(relationshipFieldCreatesForeignKey)
    .map((field) => fkIndexSql(field.name))

  const userFieldIndexes = table.fields.filter(isSingleUser).map((field) => fkIndexSql(field.name))

  return [...relationshipIndexes, ...userFieldIndexes]
}

/**
 * Generate the CREATE INDEX statements of every index the engine makes from the
 * table's declaration: unique fields and rules, autonumbers, full-text and word
 * search, foreign-key columns, `deleted_at` and the organisation. The indexes derived from how the
 * app reads the table are reconciled apart (`schema/derived-indexes-step.ts`).
 */
export const generateIndexStatements = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => [
  ...generateAutonumberIndexes(table, dialect),
  ...generateLiveUniqueIndexes(table, dialect),
  ...generateLanguageUniqueIndexes(table, dialect),
  ...generateGeolocationConstraints(table, dialect),
  ...generateFullTextSearchIndexes(table, dialect),
  ...generateWordSearchIndexes(table, dialect),
  ...generateUniqueRuleIndexes(table, dialect),
  ...generateForeignKeyIndexes(table, dialect),
  ...generateDeletedAtIndex(table, dialect),
  ...generateOrganizationIndex(table, dialect),
]
