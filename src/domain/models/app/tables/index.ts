/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// Named rather than `export *`: `table.ts` re-exports its own sub-modules
// (`./name`, `./permissions`, …), and starring those through here collides with
// the app-level `./name` in `src/domain/models/app/index.ts`.
export { TableSchema, TablesSchema } from './table'
export type { Table, Tables } from './table'
export { CommentsConfigSchema } from './comments'
export type { CommentsConfig } from './comments'
export { TableLegalKeepSchema } from './legal-keep'
export type { TableLegalKeep } from './legal-keep'
export { TableRetentionSchema } from './retention'
export type { TableRetention } from './retention'
export { TableCalendarFeedSchema } from './calendar-feed'
export type { TableCalendarFeed } from './calendar-feed'
export { BusinessRuleSchema, TableRulesSchema } from './rules'
export type { BusinessRule, TableRules } from './rules'
export { DataProtectionRuleSchema, TableDataProtectionSchema } from './data-protection'
export type { DataProtectionRule, TableDataProtection } from './data-protection'
export { TableCellColorsSchema } from './cell-colors'
export type { TableCellColors } from './cell-colors'
export { RecordTemplateSchema, RecordTemplatesSchema } from './templates'
export type { RecordTemplate, RecordTemplates } from './templates'
export { TableDateDependenciesSchema } from './date-dependencies'
export type { TableDateDependencies } from './date-dependencies'
export { TableSourceSchema } from './source'
export type { TableSource } from './source'
export { TableReadTrackingSchema } from './read-tracking'
export type { TableReadTracking } from './read-tracking'
