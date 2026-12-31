/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { isWarnedEngineRelationName } from '@/domain/models/app/tables/engine-relation-names'
import { declaresTranslatable } from '@/domain/models/app/tables/translatable-field-service'
import { qualifiedAuthTable } from './dialect-ddl'
import {
  isRelationshipField,
  isSingleUser,
  relationshipFieldCreatesForeignKey,
  shouldUseSerial,
} from './sql-field-predicates'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Whether a field gets a plain btree `UNIQUE` table constraint.
 *
 * Geolocation is excluded: Postgres `POINT` has no default btree operator class,
 * so `UNIQUE (loc)` is rejected outright. Uniqueness for those fields is
 * expressed as a UNIQUE **GiST** index by `generateIndexStatements` instead.
 *
 * **Exported because the constraint-SYNC path must apply the identical rule.**
 * Sync runs on every boot for an existing table, so a path that re-derived the
 * unique-field list without this exclusion would try to ADD the btree constraint
 * that CREATE deliberately skipped — turning a legal `geolocation` + `unique`
 * field into a schema-init failure on the SECOND boot, while the first succeeded.
 *
 * A translatable field is excluded too: it is unique within each language, held
 * by one expression index per language (`sql-language-unique-indexes.ts`), never
 * by an index over the whole map.
 */
export const isBtreeUniqueField = (
  field: Fields[number]
): field is Fields[number] & { unique: true } =>
  'unique' in field &&
  !!field.unique &&
  field.type !== 'geolocation' &&
  !declaresTranslatable(field)

/**
 * The prefix of every constraint named after a table: its DATABASE name.
 *
 * Callers pass the config name (`report-requests`, `Open Orders`); spliced as
 * is, it made the constraint name a syntax error. The derived name is the one
 * the table itself is created under, and idempotent on a name already derived.
 */
export const tableConstraintPrefix = (tableName: string): string => sanitizeTableName(tableName)

/**
 * The relation a foreign key to the config table `configName` references: its
 * database name, or the `<name>_base` that holds a view-backed table's rows.
 * `tableUsesView` is keyed by CONFIG name.
 */
const referencedRelation = (
  configName: string,
  tableUsesView?: ReadonlyMap<string, boolean>
): string => {
  const name = sanitizeTableName(configName)
  return quoteSqlIdentifier(tableUsesView?.get(configName) === true ? `${name}_base` : name)
}

/**
 * The predicate every live-rows unique index carries: a record in the trash
 * holds no value anyone else is refused. `deleted_at` is the column every soft
 * delete writes (and every table has), whatever else the table declares.
 */
export const LIVE_ROWS_PREDICATE = 'deleted_at IS NULL'

/**
 * Whether `fieldName` is, alone, the table's primary key. Such a field is unique
 * over every row by its key, trashed or not, so a `unique` flag on it keeps the
 * table-level constraint rather than the live-rows index.
 */
const isSinglePrimaryKeyField = (table: Table, fieldName: string): boolean => {
  const key = table.primaryKey
  if (key === undefined) return false
  if (key.field !== undefined) return key.field === fieldName
  return key.fields?.length === 1 && key.fields[0] === fieldName
}

/**
 * The key under which `applySchemaDefaults` lists, on a table, the unique columns
 * that a `foreignKeys` entry of some table references on their own. A symbol, so
 * it never reaches a serialised config, a checksum or the stored schema.
 */
export const REFERENCED_KEY_COLUMNS: unique symbol = Symbol('sovrium.referencedKeyColumns')

/** A table as `applySchemaDefaults` hands it to the generators. */
export type TableWithReferencedKeys = Table & {
  readonly [REFERENCED_KEY_COLUMNS]?: readonly string[]
}

/**
 * Whether `fieldName` is referenced, alone, by a `foreignKeys` entry. Both
 * engines accept a reference only to a key unique over EVERY row — a primary
 * key, a `UNIQUE` constraint or a unique index without a `WHERE` — so such a
 * field keeps its table-level constraint, trashed records included.
 */
const isReferencedKeyField = (table: Table, fieldName: string): boolean =>
  ((table as TableWithReferencedKeys)[REFERENCED_KEY_COLUMNS] ?? []).includes(fieldName)

/**
 * Whether a field's uniqueness is held by a live-rows unique index — the
 * `unique` fields of {@link isBtreeUniqueField} but two, which keep their
 * table-level constraint because they must be unique over every row: the
 * table's single-field primary key, and a field a `foreignKeys` entry
 * references on its own.
 */
export const isLiveUniqueField =
  (table: Table) =>
  (field: Fields[number]): boolean =>
    isBtreeUniqueField(field) &&
    !isSinglePrimaryKeyField(table, field.name) &&
    !isReferencedKeyField(table, field.name)

/**
 * The name of the live-rows unique index of `fieldName` on the relation
 * `relationName`: `<table>_<field>_key`, the name the table-level constraint
 * carried before, so the catalog and the plan lines stay recognisable.
 *
 * Index names are shared by the whole database on SQLite, letter case ignored,
 * so a pair that spells one of the engine's own index names
 * (`inbound_emails` + `automation_message`) takes `<table>_<field>__key`
 * instead: still in the `_key` family the rebuild and the drift read, and never
 * an index the engine already holds, which would leave the field unenforced.
 */
export const liveUniqueIndexName = (relationName: string, fieldName: string): string => {
  const derived = `${tableConstraintPrefix(relationName)}_${fieldName}_key`
  return isWarnedEngineRelationName(derived)
    ? `${tableConstraintPrefix(relationName)}_${fieldName}__key`
    : derived
}

/**
 * Generate the table-level UNIQUE constraints of a table: only the single-field
 * primary key, or a field a `foreignKeys` entry references, also declared unique
 * keeps one (PostgreSQL naming, `{table}_{column}_key`). Every other `unique` field is held by a live-rows
 * unique index (`generateIndexStatements`), which ignores records in the trash.
 *
 * Geolocation fields are excluded — see {@link isBtreeUniqueField}.
 */
export const generateUniqueConstraints = (table: Table): readonly string[] =>
  table.fields
    .filter((field) => isBtreeUniqueField(field) && !isLiveUniqueField(table)(field))
    .map(
      (field) =>
        `CONSTRAINT ${tableConstraintPrefix(table.name)}_${field.name}_key UNIQUE (${quoteSqlIdentifier(field.name)})`
    )

/**
 * Map onDelete/onUpdate values to PostgreSQL referential actions
 *
 * @param action - The referential action (cascade, set-null, restrict, etc.)
 * @param clauseType - The type of clause (delete or update)
 * @returns PostgreSQL referential action clause (e.g., " ON DELETE CASCADE")
 */
const mapReferentialAction = (
  action: string | undefined,
  clauseType: 'delete' | 'update'
): string => {
  if (!action) return ''
  const upperAction = action.toUpperCase()
  const validActions = ['CASCADE', 'SET NULL', 'SET DEFAULT', 'RESTRICT', 'NO ACTION']

  // Map 'set-null' to 'SET NULL' for PostgreSQL compatibility
  const normalizedAction = upperAction === 'SET-NULL' ? 'SET NULL' : upperAction

  // Find matching PostgreSQL action
  const postgresAction = validActions.find(
    (valid) => valid.replace(' ', '-') === normalizedAction || valid === normalizedAction
  )

  if (!postgresAction) return ''

  const clausePrefix = clauseType === 'delete' ? 'ON DELETE' : 'ON UPDATE'
  return ` ${clausePrefix} ${postgresAction}`
}

/**
 * Generate composite foreign key constraints from table.foreignKeys array
 */
const generateCompositeForeignKeyConstraints = (
  compositeForeignKeys: readonly {
    readonly name: string
    readonly fields: readonly string[]
    readonly referencedTable: string
    readonly referencedFields: readonly string[]
    readonly onDelete?: string
    readonly onUpdate?: string
  }[]
): readonly string[] =>
  compositeForeignKeys.map((fk) => {
    // Quoted: unlike a field `name`, these columns and `referencedTable` carry
    // no identifier pattern in the schema, so they reach SQL only as identifiers.
    const localFields = fk.fields.map(quoteSqlIdentifier).join(', ')
    const referencedFields = fk.referencedFields.map(quoteSqlIdentifier).join(', ')
    const onDeleteClause = mapReferentialAction(fk.onDelete, 'delete')
    const onUpdateClause = mapReferentialAction(fk.onUpdate, 'update')

    return `CONSTRAINT ${fk.name} FOREIGN KEY (${localFields}) REFERENCES ${referencedRelation(fk.referencedTable)}(${referencedFields})${onDeleteClause}${onUpdateClause}`
  })

/**
 * Generate FOREIGN KEY constraint for relationship field
 */
const generateRelationshipConstraint = (
  tableName: string,
  field: Fields[number] & { readonly type: 'relationship'; readonly relatedTable: string },
  tableUsesView?: ReadonlyMap<string, boolean>
): string => {
  const constraintName = `${tableConstraintPrefix(tableName)}_${field.name}_fkey`
  // If the related table uses a VIEW (has lookup fields), reference the base table instead
  const relatedTableName = referencedRelation(field.relatedTable, tableUsesView)

  // Build referential actions (ON DELETE, ON UPDATE)
  const onDeleteClause =
    'onDelete' in field ? mapReferentialAction(field.onDelete as string | undefined, 'delete') : ''
  const onUpdateClause =
    'onUpdate' in field ? mapReferentialAction(field.onUpdate as string | undefined, 'update') : ''

  // Use relatedField if specified, otherwise default to 'id'
  const referencedColumn = 'relatedField' in field && field.relatedField ? field.relatedField : 'id'

  return `CONSTRAINT ${constraintName} FOREIGN KEY (${quoteSqlIdentifier(field.name)}) REFERENCES ${relatedTableName}(${quoteSqlIdentifier(referencedColumn)})${onDeleteClause}${onUpdateClause}`
}

/**
 * Referential action carried by the foreign key generated for a `type: 'user'`
 * field.
 *
 * Every hand-written foreign key to the Better Auth user table names an action —
 * `CASCADE` where the row IS the user's content (sessions, comments) or
 * `SET NULL` where the row merely NAMES them (`audit_log.actor_id`,
 * `automation_runs.triggered_by_user_id`, `connections.created_by_id`). The
 * generated user-field key named none, so it defaulted to `NO ACTION`, and that
 * default is not a neutral choice: it makes an assigned account **unerasable**.
 * If any record assigns the user and was authored by somebody else, that record
 * outlives the `created_by = userId` sweep, and the closing
 * `DELETE FROM auth.user` raises a foreign-key violation that rolls back the
 * WHOLE GDPR Art. 17 purge transaction — the account can never be erased for as
 * long as the assignment exists.
 *
 * `SET NULL` is the correct member of that family: an assignment is a statement
 * ABOUT a person, not a piece of their personal data, so erasure sheds the
 * identifier and the record survives without it. `CASCADE` would silently delete
 * another author's record — over-deletion in the name of erasure.
 *
 * Applied identically on both dialects (inline in `CREATE TABLE` on SQLite,
 * inline plus `ALTER TABLE … ADD CONSTRAINT` via the boot-time constraint sync
 * on PostgreSQL) because this single string is the only emitter of that key.
 */
const USER_FIELD_ON_DELETE = ' ON DELETE SET NULL'

/** The part of a table its foreign keys are generated from. */
export interface ForeignKeyTable {
  readonly name: string
  readonly fields: readonly Fields[number][]
  /** Composite foreign keys; absent when the caller reconciles single-column keys only. */
  readonly foreignKeys?: readonly {
    readonly name: string
    readonly fields: readonly string[]
    readonly referencedTable: string
    readonly referencedFields: readonly string[]
    readonly onDelete?: string
    readonly onUpdate?: string
  }[]
}

/**
 * Generate FOREIGN KEY constraints for user fields, relationship fields, and composite foreign keys
 * Exported for use in migration system to sync FK constraints
 */
export const generateForeignKeyConstraints = (
  dialect: DatabaseDialect,
  table: ForeignKeyTable,
  tableUsesView?: ReadonlyMap<string, boolean>
): readonly string[] => {
  const { name: tableName, fields, foreignKeys: compositeForeignKeys } = table
  // Generate foreign keys for user fields (type: 'user')
  // References the Better Auth user table — `auth.user` on PostgreSQL (the
  // table lives in the dedicated `auth` schema), `auth_user` on SQLite (no
  // schemas; the namespace is a flat table-name prefix). Centralized in
  // `qualifiedAuthTable()` so the FK string output is per-dialect correct.
  //
  // `ON DELETE SET NULL` is deliberate and load-bearing (see
  // {@link USER_FIELD_ON_DELETE}): an assignment names a PERSON, it is not that
  // person's content, so shedding the identifier and keeping the record is the
  // right outcome — and it is what keeps an assigned account erasable at all.
  const userFieldConstraints = fields.filter(isSingleUser).map((field) => {
    const constraintName = `${tableConstraintPrefix(tableName)}_${field.name}_fkey`
    return `CONSTRAINT ${constraintName} FOREIGN KEY (${quoteSqlIdentifier(field.name)}) REFERENCES ${qualifiedAuthTable(dialect, 'user')}(id)${USER_FIELD_ON_DELETE}`
  })

  // Generate foreign keys for relationship fields (type: 'relationship')
  // Exclude one-to-many and many-to-many relationships as they don't create FK constraints on the parent side
  const relationshipFieldConstraints = fields
    .filter(isRelationshipField)
    // Only many-to-one relationships create a FK on the owning table; exclude
    // one-to-many (FK in related table) and many-to-many (junction table).
    .filter(relationshipFieldCreatesForeignKey)
    .map((field) => generateRelationshipConstraint(tableName, field, tableUsesView))

  // Foreign keys disabled for created-by/updated-by fields
  // Blocked by an open engine issue.
  // Infrastructure ready - uncomment lines below when issue is resolved.
  // When unblocked, the FK string MUST go through `qualifiedAuthTable('user')`
  // so the SQLite path stays correct (no `auth.` schema reference).
  const userReferenceConstraints: readonly string[] = []
  // const userReferenceConstraints = fields
  //   .filter(isUserReferenceField)
  //   .map((field) => {
  //     const constraintName = `${tableName}_${field.name}_fkey`
  //     return `CONSTRAINT ${constraintName} FOREIGN KEY (${field.name}) REFERENCES ${qualifiedAuthTable('user')}(id)`
  //   })

  // Generate composite foreign key constraints
  const compositeFKs = generateCompositeForeignKeyConstraints(compositeForeignKeys ?? [])

  return [
    ...userFieldConstraints,
    ...relationshipFieldConstraints,
    ...userReferenceConstraints,
    ...compositeFKs,
  ]
}

/**
 * Generate primary key constraint if defined
 * Skips single-field composite keys when the field is SERIAL (PRIMARY KEY is already inline)
 * Note: Special field 'id' is automatically SERIAL, so PRIMARY KEY is inline
 */
export const generatePrimaryKeyConstraint = (table: Table): readonly string[] => {
  if (table.primaryKey?.type === 'composite' && table.primaryKey.fields) {
    // For single-field composite keys, check if the field is SERIAL (PRIMARY KEY already inline)
    if (table.primaryKey.fields.length === 1) {
      const pkFieldName = table.primaryKey.fields[0]
      const pkField = table.fields.find((f) => f.name === pkFieldName)

      // Special case: 'id' field is automatically SERIAL, PRIMARY KEY is inline
      if (pkFieldName === 'id' && !pkField) {
        // PRIMARY KEY is already inline in the automatic id column definition
        return []
      }

      if (pkField && shouldUseSerial(pkField, true)) {
        // PRIMARY KEY is already inline in the SERIAL column definition
        return []
      }
    }
    return [`PRIMARY KEY (${table.primaryKey.fields.join(', ')})`]
  }
  return []
}
