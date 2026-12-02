/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { isUserListField } from '@/domain/models/app/tables/user-list-field-service'
import { isFormulaReturningArray } from '../formula/formula-utils'
import { isPhysicalColumnField } from '../sql/sql-field-predicates'
import { mapFieldTypeToPostgres } from '../sql/sql-generators'
import { postgresColumnTypeOf } from '../sql/sql-postgres-column-types'
import { translatableUsingClause } from '../sql/sql-translatable-columns'
import { mapFormulaResultTypeToPostgres } from '../sql/sql-type-mappings'
import { resolvePrimaryKeyColumnType } from '../table-operations/column-generators'
import {
  intervalDurationSubcommands,
  isIntervalDurationConversion,
} from './duration-column-conversion'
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
const resolveExpectedColumnType = (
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

/** Timestamp targets a TEXT column must be cast into explicitly. */
const TEXT_CASTABLE_TIMESTAMP_TARGETS: ReadonlySet<string> = new Set(['timestamp', 'timestamptz'])

/**
 * The `USING …` clause a given conversion needs, or `''` when PostgreSQL can
 * cast automatically.
 *
 * @param columnName - the physical column being reshaped
 * @param targetType - the raw target type, needed for the `VARCHAR(n)` length
 * @param normalizedExisting - canonical form of the live column type
 * @param normalizedTarget - canonical form of `targetType`
 */
const resolveUsingClause = (
  columnName: string,
  targetType: string,
  normalizedExisting: string,
  normalizedTarget: string
): string => {
  // TEXT → VARCHAR requires LEFT() to truncate
  if (normalizedExisting === 'text' && normalizedTarget === 'varchar') {
    const lengthMatch = targetType.match(/VARCHAR\((\d+)\)/)
    const length = lengthMatch ? lengthMatch[1] : '255'
    return ` USING LEFT(${columnName}, ${length})`
  }

  // TEXT → INTEGER requires explicit cast
  if (normalizedExisting === 'text' && normalizedTarget === 'integer') {
    return ` USING ${columnName}::INTEGER`
  }

  // TEXT → TIMESTAMP / TIMESTAMPTZ requires an explicit cast, since PostgreSQL
  // refuses to cast text to a timestamp automatically ("column cannot be cast
  // automatically") and would fail the boot.
  //
  // The `timestamptz` arm is LOAD-BEARING and easy to lose: `normalizeDataType`
  // keeps `timestamp` and `timestamptz` apart, so a test of
  // `normalizedTarget === 'timestamp'` alone would miss a TIMESTAMPTZ target.
  // The target set must name both explicitly.
  if (normalizedExisting === 'text' && TEXT_CASTABLE_TIMESTAMP_TARGETS.has(normalizedTarget)) {
    return ` USING ${columnName}::TIMESTAMPTZ`
  }

  // TIMESTAMP → TIMESTAMPTZ: the DEFAULT cast, with NO `USING` clause. The
  // ABSENCE is deliberate — do not "fix" it by adding one.
  //
  // The default cast interprets the naive stored value in the session
  // `TimeZone`, which is the exact inverse of the write that produced it
  // (`CURRENT_TIMESTAMP` is a `timestamptz` implicitly cast DOWN through that
  // same GUC), so the instant is preserved on any server whose `TimeZone` has
  // been constant — UTC or not.
  //
  // `USING <col> AT TIME ZONE 'UTC'` is strictly dominated and must NEVER be
  // used here: it ASSERTS the naive values were UTC. Measured on a
  // `Europe/Paris` server: default cast → 0 s shift; `AT TIME ZONE 'UTC'` →
  // 7200 s shift on every row. On a UTC server the two are identical, so a
  // UTC-only test cannot tell them apart.
  if (normalizedExisting === 'timestamp' && normalizedTarget === 'timestamptz') {
    return ''
  }

  // INTEGER → NUMERIC conversion (automatic, no USING clause needed)
  // PostgreSQL can implicitly convert INTEGER to NUMERIC
  return ''
}

/**
 * The `USING` clause for a `single-attachment` column moving from a bare key
 * (`VARCHAR`/`TEXT`) to `JSONB` — what happens the day a top-level form starts
 * referencing the column and turns on `storeMetadata`.
 *
 * PostgreSQL refuses `varchar → jsonb` without a cast, which aborted the boot.
 * A stored key `k` becomes `{"key": k}`, the shape the attachment reader
 * promotes to `{ key, url… }`; NULL and the empty string (no file) become NULL.
 * A JSON string (`to_jsonb(k)`) would not do: the reader leaves a string
 * untouched, so the cell would lose its URL.
 *
 * @returns the clause, or `undefined` when this is not that conversion
 */
const attachmentKeyToJsonbUsing = (
  field: Fields[number],
  columnName: string,
  normalizedExisting: string,
  normalizedTarget: string
): string | undefined =>
  field.type === 'single-attachment' &&
  normalizedTarget === 'jsonb' &&
  (normalizedExisting === 'varchar' || normalizedExisting === 'text')
    ? ` USING CASE WHEN ${columnName} IS NULL OR ${columnName} = '' THEN NULL ELSE jsonb_build_object('key', ${columnName}) END`
    : undefined

/**
 * The `USING` clause for a `user` field moving from one account (`TEXT`) to a
 * list of them (`TEXT[]`) — what happens the day a config gives it
 * `allowMultiple`. PostgreSQL refuses `text → text[]` without a cast, which
 * aborted the boot; the stored account becomes a one-person list, an empty or
 * absent one NULL.
 *
 * @returns the clause, or `undefined` when this is not that conversion
 */
const userIdToListUsing = (
  field: Fields[number],
  columnName: string,
  normalizedExisting: string,
  normalizedTarget: string
): string | undefined =>
  isUserListField(field) &&
  normalizedTarget === 'text[]' &&
  (normalizedExisting === 'varchar' || normalizedExisting === 'text')
    ? ` USING CASE WHEN ${columnName} IS NULL OR ${columnName} = '' THEN NULL ELSE ARRAY[${columnName}] END`
    : undefined

/**
 * The `user` fields holding several people whose live column still stores ONE
 * account — the keyed text column an older binary wrote — where the list
 * column (`text[]`) is expected. The full migration converts each
 * ({@link userIdToListUsing}). PostgreSQL only: on SQLite the list is JSON text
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
 * Generate ALTER COLUMN TYPE statement with USING clause if needed
 * Handles type conversions that require explicit casting or transformation
 */
export const generateAlterColumnTypeStatement = (
  tableName: string,
  field: Fields[number],
  existingDataType: string,
  tablePrimaryKeyTypes?: ReadonlyMap<string, string | undefined>
): string => {
  const targetType = resolveExpectedColumnType(field, tablePrimaryKeyTypes)
  const columnName = quoteSqlIdentifier(field.name)
  const normalizedExisting = normalizeDataType(existingDataType)
  const normalizedTarget = normalizeDataType(targetType)
  if (isIntervalDurationConversion(field, normalizedExisting, normalizedTarget)) {
    return `ALTER TABLE ${tableName} ${intervalDurationSubcommands(field, columnName)}`
  }
  const usingClause =
    attachmentKeyToJsonbUsing(field, columnName, normalizedExisting, normalizedTarget) ??
    userIdToListUsing(field, columnName, normalizedExisting, normalizedTarget) ??
    translatableUsingClause(field, columnName, normalizedExisting, normalizedTarget) ??
    resolveUsingClause(columnName, targetType, normalizedExisting, normalizedTarget)

  // A list column carries no key: the one-account column's key goes in the same
  // statement, or PostgreSQL refuses the new type as a key it cannot implement.
  const dropKey = userIdToListUsing(field, columnName, normalizedExisting, normalizedTarget)
    ? userKeyNames(tableName, field.name)
        .map((name) => `DROP CONSTRAINT IF EXISTS ${quoteSqlIdentifier(name)}, `)
        .join('')
    : ''
  return `ALTER TABLE ${tableName} ${dropKey}ALTER COLUMN ${quoteSqlIdentifier(field.name)} TYPE ${targetType}${usingClause}`
}

/** The suffix of the relation holding a view-backed table's rows (`getBaseTableName`). */
const BASE_SUFFIX = '_base'

/**
 * The names the one-account key of `column` can carry on `relation`. A key is
 * named after the CONFIG table (`sql-key-constraints.ts`), and a view-backed
 * table's rows — so its key — live in `<name>_base`: altered there, the key is
 * still `<name>_<column>_fkey`. Each is dropped `IF EXISTS`, and a `DROP
 * CONSTRAINT` only ever reaches the relation it names.
 */
const userKeyNames = (relation: string, column: string): readonly string[] => {
  const sanitized = sanitizeTableName(relation)
  const prefixes = sanitized.endsWith(BASE_SUFFIX)
    ? [sanitized, sanitized.slice(0, -BASE_SUFFIX.length)]
    : [sanitized]
  return prefixes.map((prefix) => `${prefix}_${column}_fkey`)
}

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
