/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import {
  CODE_TRIES,
  NUMBER_CODE_WINDOW_MS,
  PENDING_CODE_RETENTION_MS,
} from '@/domain/models/app/auth/phone-sign-in-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseService } from './drizzle/layer'

/** How long a text sent is kept: the hour the limits read, and the next. */
const SENT_TEXT_RETENTION_MS = 2 * 60 * 60 * 1000

/**
 * The bounded sweep of the texted-code tables (`auth.phone_code`,
 * `auth.phone_code_send`): every dead code (expired, or its tries spent) once
 * out of the ten minutes the per-number bound counts it, every code a day old
 * whatever its state, and every text older than the
 * limits read. Two indexed deletes; run at each request for a code and in the
 * daily sweep of expired sign-in rows.
 */
export const sweepPhoneCodes = async (database: DatabaseService, now: number): Promise<void> => {
  const { client, dialect } = database
  await executeRawOn(
    dialect.kind,
    client,
    sql`DELETE FROM ${dialect.sql.authTableRef('phone_code')}
        WHERE ((expires_at <= ${now} OR attempts >= ${CODE_TRIES})
            AND created_at <= ${now - NUMBER_CODE_WINDOW_MS})
          OR created_at <= ${now - PENDING_CODE_RETENTION_MS}`
  )
  await executeRawOn(
    dialect.kind,
    client,
    sql`DELETE FROM ${dialect.sql.authTableRef('phone_code_send')}
        WHERE created_at <= ${now - SENT_TEXT_RETENTION_MS}`
  )
}
