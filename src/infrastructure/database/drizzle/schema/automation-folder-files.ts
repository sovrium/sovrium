/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * Automation Folder Files Table
 *
 * The record of the files a `folder` trigger handled ([internal ref] D7), per
 * automation and folder: one row per file, holding the version (size,
 * modification time and identity on disk, as one text) a run was last started
 * for. The row whose `path` is empty marks the folder as looked at: an
 * automation without it has never seen the folder, and its first look records
 * what is there without starting anything. A row is forgotten once its file is
 * gone, so the table holds at most one row per file present in each watched
 * folder.
 */
export const automationFolderFiles = systemSchema.table(
  'automation_folder_files',
  {
    automationName: text('automation_name').notNull(),
    folder: text('folder').notNull(),
    path: text('path').notNull(),
    version: text('version').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.automationName, table.folder, table.path] })]
)
