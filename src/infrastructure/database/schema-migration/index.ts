/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Schema Migration Helpers
 *
 * This module provides utilities for database schema migrations:
 * - Table operations (rename, drop obsolete)
 * - Column detection (add, drop, modify)
 * - Type conversions and nullability changes
 * - Constraint synchronization (unique, foreign key, check)
 * - Index synchronization
 *
 * All functions use Effect for type-safe error handling.
 */

// Type exports
export type { ColumnDrop, ExistingColumnInfo } from './column-detection'
export { type TransactionLike as BunSQLTransaction } from '../sql/sql-execution'

// Constants
export { PROTECTED_SYSTEM_TABLES } from './constants'

// Rename detection
export { detectFieldRenames, detectTableRenames } from './rename-detection'

// Table operations
export {
  renameTablesIfNeeded,
  dropObsoleteTables,
  findObsoleteTables,
  obsoleteTableDropStatement,
  planViewTopology,
  reconcileViewTopology,
  type ObsoleteTable,
  type ViewTopologyStep,
} from './table-operations'

// Each many-to-many field's own link table
export { splitSharedLinkTables } from './link-table-splits'

// Type utilities
export { normalizeDataType, doesColumnTypeMatch, findDriftedFormulaColumns } from './type-utils'
export { generateAlterColumnTypeStatement } from './column-type-conversion'

// Column detection
export {
  needsIdColumnRecreation,
  findColumnsToAdd,
  findColumnsToDrop,
  filterModifiableFields,
  findTypeChanges,
  generateNotNullValidationQuery,
  generateBackfillQuery,
  findNullabilityChanges,
  findDefaultValueChanges,
  buildColumnStatements,
} from './column-detection'

// Column changes, judged
export {
  judgeColumnChanges,
  previousTableUnderNewNames,
  type ColumnChanges,
} from './column-change-plan'

// Migration statement generation
export { generateAlterTableStatements, needsTableRecreation } from './migration-statements'
export {
  isTableDefinitionUnchanged,
  needsDefinitionReconciliation,
  findPreviousTableDefinition,
  formulaColumnsNeedRebuild,
  formulaColumnsReshaped,
  hasDriftedFormulaColumns,
} from './table-definition-drift'

// Constraint synchronization
export {
  syncUniqueConstraints,
  syncForeignKeyConstraints,
  syncCheckConstraints,
} from './constraint-sync'

// Index synchronization
export { syncIndexes } from './index-sync'
