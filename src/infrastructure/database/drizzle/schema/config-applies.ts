/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { integer, jsonb, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * `system.config_applies` — one row per configuration this database has
 * recorded, the first time a start or a reload applies it. Its insert is what
 * announces a configuration to the `config-applied` automations.
 *
 * The row is inserted only if its version is absent, and the process whose
 * insert lands is the one that queues the runs, in the same transaction
 * (`config_apply_runs`). A configuration recorded before is never announced
 * again: two processes on different configurations of one database (a rolling
 * deploy) announce each once, and going back to an earlier one announces
 * nothing. `generation` is the order of the rows, so the next one names the
 * last as the version it replaced.
 *
 * Holds checksums and paths only. `page_hashes` maps each page path to a
 * digest of the page, and `file_hashes` each config file (relative to the
 * config's directory) to a digest of its bytes, so the next apply can name
 * the pages and files that changed. Never the configuration's content, a
 * variable or a page's copy.
 */
export const configApplies = systemSchema.table(
  'config_applies',
  {
    /** sha256 of the configuration as written, `$env` references unresolved (64 hex characters). */
    version: text('version').notNull(),

    /** Checksum of the configuration it replaced; empty on the first apply. */
    previousVersion: text('previous_version').notNull().default(''),

    /** 1 for the first configuration recorded, then the last row's generation plus one. */
    generation: integer('generation').notNull(),

    /** `start` or `reload`. */
    source: text('source').notNull(),

    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),

    /** `{ "<page path>": "<digest>" }`. */
    pageHashes: jsonb('page_hashes').notNull(),

    /** `{ "<config file>": "<digest>" }`; null when they were not read. */
    fileHashes: jsonb('file_hashes'),
  },
  (table) => [uniqueIndex('config_applies_version_unique').on(table.version)]
)

/**
 * `system.config_apply_runs` — a mark per run an apply queued that no process
 * has started yet. Written in the transaction that records the apply, beside
 * the run's `queued` row, and cleared when a process claims the run. The boot
 * reaper spares a marked run, and the next start begins it: a stop between the
 * apply and the start of its runs loses none of them.
 */
export const configApplyRuns = systemSchema.table('config_apply_runs', {
  /** The `automation_runs` row the apply queued. */
  runId: text('run_id').primaryKey(),

  /** The configuration whose apply queued it. */
  version: text('version').notNull(),

  queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
})
