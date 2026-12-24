/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isUserListField } from '@/domain/models/app/tables/user-list-field-service'
import { isFormulaReturningArray } from '../formula/formula-utils'
import { isPhysicalColumnField } from '../sql/sql-field-predicates'
import { mapFieldTypeToPostgres } from '../sql/sql-generators'
import { postgresColumnTypeOf } from '../sql/sql-postgres-column-types'
import { mapFormulaResultTypeToPostgres } from '../sql/sql-type-mappings'
import { resolvePrimaryKeyColumnType } from '../table-operations/column-generators'
import type { Fields } from '@/domain/models/app/tables/fields'

/**
 * Canonical form of a timestamp type, keeping the zone-aware and zone-naive
 * variants APART.
 *
 * PostgreSQL spells the same two types several ways: `TIMESTAMPTZ` (the DDL
 * shorthand this codebase emits) and `timestamp with time zone` /
 * `timestamp without time zone` (what `information_schema.columns` reports),
 * each optionally carrying a `(p)` precision.
 *
 * Collapsing all of them onto `'timestamp'` — as this function's caller did
 * until the columns were unified — made `doesColumnTypeMatch` report equality
 * across the two, so no migration ever fired between them and a database could
 * silently hold both forms of the same logical column forever.
 *
 * Note the substring test order is not load-bearing: `'without time zone'` is
 * checked first, and `'with time zone'` is NOT a substring of
 * `'without time zone'` ("with" is followed by "out"), so either order agrees.
 * It is checked first for the reader, not the parser.
 */
const normalizeTimestampType = (normalized: string): string => {
  if (normalized.startsWith('timestamptz')) return 'timestamptz'
  if (normalized.includes('without time zone')) return 'timestamp'
  if (normalized.includes('with time zone')) return 'timestamptz'
  return 'timestamp'
}

/**
 * Normalize PostgreSQL data type for comparison
 * Maps similar types to a canonical form (e.g., 'varchar' and 'character varying' both map to 'varchar')
 * Strips length specifiers and precision for type matching
 */
export const normalizeDataType = (dataType: string): string => {
  const normalized = dataType.toLowerCase().trim()

  // Map 'character varying' to 'varchar' for easier comparison
  if (normalized.startsWith('character varying')) return 'varchar'
  if (normalized.startsWith('timestamp')) return normalizeTimestampType(normalized)
  if (normalized.startsWith('numeric') || normalized.startsWith('decimal')) return 'numeric'

  // Map PostgreSQL ARRAY type to text[] for comparison with field type mappings
  // information_schema.columns returns 'ARRAY' for all array columns
  if (normalized === 'array') return 'text[]'

  // Strip length specifiers for varchar, char, etc.
  // varchar(255) → varchar, char(10) → char, numeric(10,2) → numeric
  const withoutLength = normalized.replace(/\([^)]*\)/, '')

  return withoutLength
}

/**
 * The SQL type a field's column is EXPECTED to declare.
 *
 * For every field type but one this is the plain field-type mapping. The
 * exception is `relationship`: its mapping is the hardcoded `INTEGER`, which is
 * only correct when the referenced table keeps the default serial primary key.
 * A parent with a `text` / `uuid` / `bigserial` primary key — including the
 * implicit `text` one `applySchemaDefaults` grants every `auth.scopeTables`
 * member — needs an FK column of the MATCHING type, so the expectation must be
 * resolved through {@link resolvePrimaryKeyColumnType} exactly as the CREATE
 * path does.
 *
 * Without this, the migrate path measured a correctly-typed TEXT foreign key
 * against the INTEGER mapping, called it a type mismatch, and emitted
 * `ALTER COLUMN <fk> TYPE INTEGER USING <fk>::INTEGER` against a live column
 * carrying string parent ids — failing the boot.
 *
 * Falls back to the field-type mapping when the map has no entry for the
 * related table (unknown parent), preserving the historical INTEGER default.
 *
 * The expectation is spoken in PostgreSQL's vocabulary, like the field-type
 * mapping beside it: the type comparisons it feeds run on PostgreSQL only.
 */
export const resolveExpectedColumnType = (
  field: Fields[number],
  tablePrimaryKeyTypes?: ReadonlyMap<string, string | undefined>
): string =>
  field.type === 'formula'
    ? formulaColumnType(field)
    : field.type === 'relationship' &&
        'relatedTable' in field &&
        typeof field.relatedTable === 'string' &&
        tablePrimaryKeyTypes?.has(field.relatedTable) === true
      ? resolvePrimaryKeyColumnType(tablePrimaryKeyTypes.get(field.relatedTable), 'postgres')
      : mapFieldTypeToPostgres(field)

/**
 * The column type a formula is stored in: its `resultType`'s type, as the
 * column generator declares it — with `[]` for a formula returning an array.
 * Read as the plain `formula` mapping (`TEXT`), every numeric formula column
 * looked mistyped, and the next migration of its table converted it to TEXT.
 */
function formulaColumnType(field: Fields[number]): string {
  const base = mapFormulaResultTypeToPostgres(
    'resultType' in field && typeof field.resultType === 'string' ? field.resultType : undefined
  )
  const formula = 'formula' in field && typeof field.formula === 'string' ? field.formula : ''
  return isFormulaReturningArray(formula) && !base.endsWith('[]') ? `${base}[]` : base
}

/**
 * Check if column data type matches the expected type from schema
 *
 * @param tablePrimaryKeyTypes - Map of table name → `primaryKey.type`, so a
 *   `relationship` field is measured against the referenced table's primary-key
 *   type rather than the hardcoded INTEGER mapping.
 */
export const doesColumnTypeMatch = (
  field: Fields[number],
  existingDataType: string,
  tablePrimaryKeyTypes?: ReadonlyMap<string, string | undefined>
): boolean => {
  // A column the app's `postgres.columns` types is converted by its own step.
  if (postgresColumnTypeOf(field) !== undefined) return true
  const expectedType = resolveExpectedColumnType(field, tablePrimaryKeyTypes)
  const normalizedExpected = normalizeDataType(expectedType)
  const normalizedExisting = normalizeDataType(existingDataType)

  // For varchar/text types, check if both are string types
  if (
    (normalizedExpected === 'varchar' || normalizedExpected === 'text') &&
    (normalizedExisting === 'varchar' || normalizedExisting === 'text')
  ) {
    // Match if both are string types (varchar/text are interchangeable for our purposes)
    return normalizedExpected === normalizedExisting
  }

  // For other types, exact match required
  return normalizedExpected === normalizedExisting
}

/**
 * The formula columns of a table whose live type is not the type this version
 * declares for them, by name.
 *
 * Earlier versions measured every formula column against the plain `formula`
 * mapping (`TEXT`), so the first migration of a table after any edit converted
 * its numeric, date and boolean formula columns to TEXT — generated ones
 * included. The config of such a deployment does not change on upgrade, so
 * nothing else would ever look at those columns again, and every write to the
 * table kept failing (`text + integer` in the formula trigger). A formula column
 * holds no value of its own, so the repair is a rebuild of the table and a
 * recompute of its trigger formulas; this names the columns that need it.
 *
 * A formula returning an array is left out: `information_schema` reports every
 * array as `ARRAY`, so its element type cannot be compared. PostgreSQL only —
 * a SQLite column declares an affinity, and no version ever converted one.
 *
 * @param liveTypes - column name → the `data_type` the catalog reports
 */
export const findDriftedFormulaColumns = (
  fields: readonly Fields[number][],
  liveTypes: ReadonlyMap<string, string>
): readonly string[] =>
  fields.flatMap((field) => {
    if (field.type !== 'formula' || !isPhysicalColumnField(field, fields)) return []
    if ('formula' in field && isFormulaReturningArray(String(field.formula))) return []
    const live = liveTypes.get(field.name)
    return live === undefined || doesColumnTypeMatch(field, live) ? [] : [field.name]
  })

/**
 * The `user` fields holding several people whose live column still stores ONE
 * account — the keyed text column an older binary wrote — where the list
 * column (`text[]`) is expected. The full migration converts each
 * (`userIdToListUsing` in `column-type-conversion.ts`). PostgreSQL only: on SQLite the list is JSON text
 * in the same column, and the catalog map is empty.
 *
 * @param liveTypes - column name → the `data_type` the catalog reports
 */
export const findOneAccountListColumns = (
  fields: readonly Fields[number][],
  liveTypes: ReadonlyMap<string, string>
): readonly string[] =>
  fields
    .filter((field) => {
      const type = liveTypes.get(field.name)
      return isUserListField(field) && type !== undefined && type !== 'ARRAY'
    })
    .map((field) => field.name)

/**
 * Whether reshaping `existingDataType` into this field's type is the gated
 * `timestamp → timestamptz` conversion.
 *
 * That conversion is deliberately NOT owned by the ordinary migration path: it
 * rewrites the whole table under an `ACCESS EXCLUSIVE` lock, and it is only
 * instant-preserving under an assumption about the server's `TimeZone` that the
 * platform cannot verify on its own. It is therefore excluded from
 * `findTypeChanges` and owned end-to-end by the boot-time reconciler, which
 * gates it behind an operator opt-in and a `TimeZone` preflight.
 */
export const isGatedTimestamptzConversion = (
  field: Fields[number],
  existingDataType: string
): boolean =>
  normalizeDataType(existingDataType) === 'timestamp' &&
  normalizeDataType(mapFieldTypeToPostgres(field)) === 'timestamptz'
