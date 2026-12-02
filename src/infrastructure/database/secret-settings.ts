/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one statement that hands a transaction the declared database secrets:
 * each setting set for that transaction only (`set_config(…, true)`), so
 * PostgreSQL undoes it at commit and at rollback. Names and values travel as
 * two BOUND arrays: neither is ever written into the text of a statement, and
 * no logger Sovrium runs prints a statement's bound values.
 *
 * A database function call runs it in its own transaction; a records API write
 * runs it at the head of its transaction, beside the requester, only when the
 * route handed it trigger secrets.
 */

import { sql, type SQL } from 'drizzle-orm'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { SecretSetting } from '@/domain/models/app/postgres/secrets/secret-setting-service'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** The statement setting every one of `settings` for the transaction, names and values bound. */
export const secretSettingsSql = (settings: readonly SecretSetting[]): SQL => {
  const names = sql.param(settings.map((entry) => entry.setting))
  const values = sql.param(settings.map((entry) => entry.value))
  return sql`SELECT set_config(s.name, s.value, true) FROM unnest(${names}::text[], ${values}::text[]) AS s(name, value)`
}

/**
 * Hand a write's transaction the secrets its route resolved for its triggers:
 * one statement, and none at all when there are none (every write no listed
 * caller makes on a table with a declared trigger) or on SQLite.
 */
export const stampTriggerSecrets = async (
  runner: Readonly<RawSqlRunner>,
  dialect: DatabaseDialect,
  settings: readonly SecretSetting[]
): Promise<void> => {
  if (dialect !== 'postgres' || settings.length === 0) return
  await executeRawOn(dialect, runner, secretSettingsSql(settings))
}
