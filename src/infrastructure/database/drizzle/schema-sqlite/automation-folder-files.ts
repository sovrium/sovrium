/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { integer, primaryKey, text } from 'drizzle-orm/sqlite-core'
import { systemTable } from './table-helpers'

/** Automation Folder Files Table — sqlite-core mirror of `schema/automation-folder-files.ts`. */
export const automationFolderFiles = systemTable(
  'automation_folder_files',
  {
    automationName: text('automation_name').notNull(),
    folder: text('folder').notNull(),
    path: text('path').notNull(),
    version: text('version').notNull(),
    recordedAt: integer('recorded_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.automationName, table.folder, table.path] })]
)
