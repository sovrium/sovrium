/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a PostgreSQL column reaches the type its field now declares: the
 * `ALTER COLUMN … TYPE … USING …` of the in-place change, and the same
 * conversion as the expression a table rebuild copies the column through.
 *
 * Split out of `type-utils.ts`, which keeps the type comparisons.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { declaresTranslatable } from '@/domain/models/app/tables/translatable-field-service'
import { isUserListField } from '@/domain/models/app/tables/user-list-field-service'
import { postgresColumnTypeOf } from '../sql/sql-postgres-column-types'
import { translatableUsingClause } from '../sql/sql-translatable-columns'
import { areTypesCompatible } from '../table-operations/type-compatibility'
import {
  intervalDurationSubcommands,
  intervalSecondsExpression,
  isIntervalDurationConversion,
} from './duration-column-conversion'
import { normalizeDataType, resolveExpectedColumnType } from './type-utils'
import type { Fields } from '@/domain/models/app/tables/fields'

/** Timestamp targets a TEXT column must be cast into explicitly. */
const TEXT_CASTABLE_TIMESTAMP_TARGETS: ReadonlySet<string> = new Set(['timestamp', 'timestamptz'])

/** The two text types, in their canonical form. */
const TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'varchar'])

/** Targets a text column reaches through PostgreSQL's input function. */
const TEXT_PARSED_TARGETS: ReadonlySet<string> = new Set(['integer', 'numeric', 'boolean'])

/** Whether a text column reaches `normalizedTarget` through PostgreSQL's input function. */
const isTextParse = (normalizedExisting: string, normalizedTarget: string): boolean =>
  TEXT_TYPES.has(normalizedExisting) && TEXT_PARSED_TARGETS.has(normalizedTarget)

/**
 * The conversion of a column, for the pairs one expression is enough for.
 *
 * Long or short text → INTEGER / NUMERIC / BOOLEAN: PostgreSQL will not cast
 * either text type on its own ("cannot be cast automatically"); its input
 * function converts each value or refuses the statement.
 *
 * JSONB → text: a JSON string without its quotes, an object, a list or a number
 * as it is written. It answers TEXT even for a short text, so a rebuild's copy
 * refuses a value too long for it, as the in-place change does: an explicit
 * cast to VARCHAR(n) cuts it without a word.
 */
const plainConversion = (
  columnName: string,
  targetType: string,
  normalizedExisting: string,
  normalizedTarget: string
): string | undefined => {
  if (isTextParse(normalizedExisting, normalizedTarget))
    return `${columnName}::${normalizedTarget === 'integer' ? 'INTEGER' : targetType}`
  return normalizedExisting === 'jsonb' && TEXT_TYPES.has(normalizedTarget)
    ? `${columnName} #>> '{}'`
    : undefined
}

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

  const plain = plainConversion(columnName, targetType, normalizedExisting, normalizedTarget)
  if (plain !== undefined) return ` USING ${plain}`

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

/** What a conversion reads besides the field and its live column. */
export interface ConversionContext {
  readonly tablePrimaryKeyTypes?: ReadonlyMap<string, string | undefined> | undefined
  /** The fields whose last definition was translatable, by the name they have now. */
  readonly translatableBefore?: ReadonlySet<string> | undefined
}

/** The fields a previous table definition declares translatable, by name. */
export const translatableFieldsOf = (previous: object | undefined): ReadonlySet<string> => {
  const fields = (previous as { readonly fields?: unknown } | undefined)?.fields
  return new Set(
    (Array.isArray(fields) ? (fields as readonly Fields[number][]) : [])
      .filter(declaresTranslatable)
      .map((field) => field.name)
  )
}

/** How one column reaches the type its field now declares: the type, and the `USING` clause or `''`. */
const conversionOf = (
  field: Fields[number],
  existingDataType: string,
  { tablePrimaryKeyTypes, translatableBefore }: ConversionContext = {}
) => {
  const targetType = resolveExpectedColumnType(field, tablePrimaryKeyTypes)
  const columnName = quoteSqlIdentifier(field.name)
  const normalizedExisting = normalizeDataType(existingDataType)
  const normalizedTarget = normalizeDataType(targetType)
  const usingClause =
    attachmentKeyToJsonbUsing(field, columnName, normalizedExisting, normalizedTarget) ??
    userIdToListUsing(field, columnName, normalizedExisting, normalizedTarget) ??
    translatableUsingClause(
      field,
      columnName,
      { normalizedExisting, normalizedTarget },
      translatableBefore?.has(field.name) === true
    ) ??
    resolveUsingClause(columnName, targetType, normalizedExisting, normalizedTarget)
  return { targetType, columnName, normalizedExisting, normalizedTarget, usingClause }
}

/**
 * The expression a PostgreSQL table rebuild copies a retyped column through:
 * the conversion the in-place `ALTER COLUMN … TYPE` uses, or a plain cast when
 * PostgreSQL needs none. A value it cannot convert fails the copy, inside the
 * migration's transaction, so the rebuild never stores a NULL in its place.
 */
export const columnConversionExpression = (
  field: Fields[number],
  existingDataType: string,
  context?: ConversionContext
): string => {
  const conversion = conversionOf(field, existingDataType, context)
  const { targetType, columnName, normalizedExisting, normalizedTarget, usingClause } = conversion
  if (isIntervalDurationConversion(field, normalizedExisting, normalizedTarget))
    return intervalSecondsExpression(columnName)
  return usingClause === ''
    ? `CAST(${columnName} AS ${targetType})`
    : usingClause.replace(/^ USING /, '')
}

/**
 * Generate ALTER COLUMN TYPE statement with USING clause if needed
 * Handles type conversions that require explicit casting or transformation
 */
export const generateAlterColumnTypeStatement = (
  tableName: string,
  field: Fields[number],
  existingDataType: string,
  context?: ConversionContext
): string => {
  const { targetType, columnName, normalizedExisting, normalizedTarget, usingClause } =
    conversionOf(field, existingDataType, context)
  if (isIntervalDurationConversion(field, normalizedExisting, normalizedTarget)) {
    return `ALTER TABLE ${tableName} ${intervalDurationSubcommands(field, columnName)}`
  }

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
 * Field types a rebuild copies only when their type is unchanged: a formula is
 * computed again, and a relationship's column follows the key of the table it
 * points at, whose rows the rebuild of that table renumbers.
 */
const NEVER_CONVERTED: ReadonlySet<string> = new Set(['formula', 'relationship'])

/**
 * The columns a PostgreSQL rebuild copies through a conversion, by name: every
 * field column the old and new tables share whose type changed. A retyped column
 * left out of the copy would come back NULL in every row.
 *
 * A column the app's `postgres.columns` types takes the cast its own step
 * gives it in place (`postgres-columns-step.ts`), which then finds it done. The `id` column follows the primary key the
 * table declares.
 */
export const retypedColumnConversions = (
  params: ConversionContext & {
    readonly fields: readonly Fields[number][]
    readonly existingColumns: ReadonlyMap<string, { readonly dataType: string }>
    readonly newColumns: ReadonlyMap<string, { readonly dataType: string }>
  }
): ReadonlyMap<string, string> =>
  new Map(
    params.fields.flatMap((field): readonly (readonly [string, string])[] => {
      const before = params.existingColumns.get(field.name)?.dataType
      const after = params.newColumns.get(field.name)?.dataType
      if (before === undefined || after === undefined || field.name === 'id') return []
      if (NEVER_CONVERTED.has(field.type)) return []
      if (areTypesCompatible(before.toLowerCase(), after.toLowerCase())) return []
      const typed = postgresColumnTypeOf(field)
      return typed === undefined
        ? [[field.name, columnConversionExpression(field, before, params)]]
        : [[field.name, `(${quoteSqlIdentifier(field.name)})::text::${typed.type}`]]
    })
  )
