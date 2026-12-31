/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { TransactionOn } from '@/infrastructure/database/drizzle/layer'

/**
 * Erasure: the `share` and `unshare` activity entries whose PERSON recipient
 * was the erased account go, matched by her address (or, on a removal whose
 * address could not be read, her account id). They describe her access and
 * hold her address. An entry naming a group stays: it describes the group.
 * Every value is bound, and `action` and `changes` are named as columns.
 */
export async function deleteShareEntriesNaming(
  { tx, dialect }: TransactionOn,
  person: { readonly userId: string; readonly email: string | undefined }
): Promise<void> {
  const recipients = [person.userId, ...(person.email ? [person.email.toLowerCase()] : [])]
  const table = dialect.sql.systemTableRef('activity_logs')
  // The two keys are this module's own constants, never a caller's value.
  const field = (key: 'recipientKind' | 'recipient') =>
    dialect.kind === 'postgres'
      ? // sql-literal: identifier -- `key` is one of this module's two constant key names
        sql.raw(`(changes ->> '${key}')`)
      : // sql-literal: identifier -- `key` is one of this module's two constant key names
        sql.raw(`json_extract(changes, '$.${key}')`)
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${table}
        WHERE action IN (${'share'}, ${'unshare'})
          AND ${field('recipientKind')} = ${'user'}
          AND lower(${field('recipient')}) IN (${sql.join(
            recipients.map((recipient) => sql`${recipient.toLowerCase()}`),
            sql`, `
          )})`
  )
}
