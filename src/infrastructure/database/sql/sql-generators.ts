/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SQL Generators - PostgreSQL DDL Generation for Sovrium Tables
 *
 * This module coordinates SQL generation for table creation, constraints, and relationships.
 * Implementation is split across focused modules:
 * - sql-type-mappings.ts: Field type → PostgreSQL type conversions
 * - sql-field-predicates.ts: Field type checking functions
 * - sql-column-generators.ts: Column definition generation
 * - sql-check-constraints.ts: CHECK constraint generation
 * - sql-key-constraints.ts: UNIQUE, FOREIGN KEY, PRIMARY KEY constraints
 * - sql-junction-tables.ts: Many-to-many relationship tables
 */

import {
  generateArrayConstraints,
  generateBarcodeConstraints,
  generateColorConstraints,
  generateCustomCheckConstraints,
  generateEnumConstraints,
  generateMultiSelectConstraints,
  generateMultipleAttachmentsConstraints,
  generateNumericConstraints,
  generateProgressConstraints,
  generateRichTextConstraints,
  generateStatusConstraints,
} from './sql-check-constraints'
import {
  generateForeignKeyConstraints,
  generatePrimaryKeyConstraint,
  generateUniqueConstraints,
} from './sql-key-constraints'
import { generateTranslatableConstraints } from './sql-translatable-columns'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

// Re-export from sql-type-mappings
export { mapFieldTypeToPostgres } from './sql-type-mappings'

// Re-export from sql-field-predicates
export {
  isFieldNotNull,
  isRelationshipField,
  isUserField,
  isSingleUser,
  isUserReferenceField,
  relationshipFieldCreatesForeignKey,
} from './sql-field-predicates'

// Re-export from sql-column-generators
export { generateColumnDefinition } from './sql-column-generators'

// Re-export from sql-key-constraints
export {
  generateForeignKeyConstraints,
  generateUniqueConstraints,
  isBtreeUniqueField,
  isLiveUniqueField,
  LIVE_ROWS_PREDICATE,
} from './sql-key-constraints'
export { liveUniqueIndexNameOf } from './sql-shared-unique-names'

// Re-export from sql-junction-tables
export {
  generateJunctionTableDDL,
  generateJunctionTableName,
  junctionKeyColumns,
  toSingular,
} from './sql-junction-tables'

/**
 * Generate table constraints (CHECK constraints, UNIQUE constraints, FOREIGN KEY, primary key, etc.)
 * written for `dialect`.
 */
export const generateTableConstraints = (
  table: Table,
  dialect: DatabaseDialect,
  tableUsesView?: ReadonlyMap<string, boolean>,
  skipForeignKeys?: boolean
): readonly string[] => [
  ...generateArrayConstraints(table.fields, dialect),
  ...generateMultipleAttachmentsConstraints(table.fields, dialect),
  ...generateNumericConstraints(table.fields),
  ...generateProgressConstraints(table.fields),
  ...generateEnumConstraints(table.fields),
  ...generateMultiSelectConstraints(table.fields, dialect),
  ...generateStatusConstraints(table.fields),
  ...generateRichTextConstraints(table.fields),
  ...generateBarcodeConstraints(table.fields, dialect),
  ...generateColorConstraints(table.fields, dialect),
  ...generateTranslatableConstraints(table.fields, dialect),
  ...generateCustomCheckConstraints(table.constraints),
  ...generatePrimaryKeyConstraint(table),
  ...generateUniqueConstraints(table),
  ...(skipForeignKeys ? [] : generateForeignKeyConstraints(dialect, table, tableUsesView)),
]
