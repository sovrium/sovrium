/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { phoneKeyedHash } from '@/infrastructure/auth/phone-keyed-hash'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { TransactionOn } from '@/infrastructure/database/drizzle/layer'

/**
 * Delete the pending texted codes of the erased person's confirmed number,
 * inside the erasure's transaction and before her row goes. A pending code is
 * keyed by the keyed hash of the number it was texted to and names no account,
 * so the number is read off her row and hashed the way the store hashes it.
 * The number itself leaves with her row.
 */
export async function deletePendingPhoneCodes(
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<void> {
  const rows = (await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT phone_number FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}`
  )) as readonly { readonly phone_number?: unknown }[]
  const number = rows[0]?.phone_number
  if (typeof number !== 'string' || number === '') return
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${dialect.sql.authTableRef('phone_code')}
        WHERE number_hash = ${phoneKeyedHash('number', number)}`
  )
}
