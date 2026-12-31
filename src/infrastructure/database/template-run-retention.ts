/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The repeat ledger of record templates is pruned by the daily retention
 * sweep: a ledger row only has to outlive the minute it guards, so a row is
 * kept {@link TEMPLATE_RUN_RETENTION_DAYS} days, then deleted.
 */

import { sql, type SQL } from 'drizzle-orm'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { executeRawOn } from './sql/dialect-execute'
import type { DatabaseService, Dialect } from './drizzle/layer'

/** How long a ledger row is kept. */
export const TEMPLATE_RUN_RETENTION_DAYS = 30

const DAY_MS = 86_400_000

/** The statement deleting every ledger row scheduled before `cutoffMs`, each deleted row answered. */
export const templateRunPruneStatement = (dialect: Dialect['kind'], cutoffMs: number): SQL =>
  dialect === 'sqlite'
    ? sql`DELETE FROM ${sql.identifier('system_template_runs')} WHERE ${sql.identifier('scheduled_at')} < ${cutoffMs} RETURNING 1 AS gone`
    : sql`DELETE FROM ${sql.identifier('system')}.${sql.identifier('template_runs')} WHERE ${sql.identifier('scheduled_at')} < ${new Date(cutoffMs).toISOString()}::timestamptz RETURNING 1 AS gone`

/**
 * Delete the ledger rows past {@link TEMPLATE_RUN_RETENTION_DAYS}. Never
 * throws: a failure is logged with its cause and answered as none deleted, so
 * the sweep that runs it keeps its own count, and tomorrow's sweep retries.
 *
 * @param now - the reference instant, injected so the prune is testable.
 * @returns the count of rows it deleted.
 */
export async function pruneTemplateRuns(
  database: DatabaseService,
  now: Readonly<Date> = new Date()
): Promise<number> {
  const cutoff = now.getTime() - TEMPLATE_RUN_RETENTION_DAYS * DAY_MS
  try {
    const rows = await executeRawOn(
      database.dialect.kind,
      database.client,
      templateRunPruneStatement(database.dialect.kind, cutoff)
    )
    logInfo(`[template-runs] Deleted ${String(rows.length)} repeat ledger row(s)`)
    return rows.length
  } catch (cause) {
    // Swallowed on purpose: the ledger only reclaims space, and tomorrow retries.
    logError('[template-runs] pruning the repeat ledger failed', cause)
    return 0
  }
}
