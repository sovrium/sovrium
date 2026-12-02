/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, sql } from 'drizzle-orm'
import {
  RecordTranslationMemoryDatabaseError,
  RecordTranslationMemoryRepository,
} from '@/application/ports/repositories/ai/record-translation-memory-repository'
import {
  layerOverDatabase,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { recordTranslations as memoryPg } from '@/infrastructure/database/drizzle/schema/record-translations'
import { recordTranslations as memorySqlite } from '@/infrastructure/database/drizzle/schema-sqlite/record-translations'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

/** The table of the engine the layer speaks, chosen from the layer's own dialect. */
const memoryOn = (dialect: Dialect): typeof memoryPg =>
  // eslint-disable-next-line sovrium/no-double-assertion -- the SQLite mirror declares every column of the PostgreSQL table with the same JS type (resolveDialectSchema's own claim), and the queries read only those columns
  dialect.kind === 'sqlite' ? (memorySqlite as unknown as typeof memoryPg) : memoryPg

/** Wrap a DB promise, adapting failures to RecordTranslationMemoryDatabaseError. */
const wrap = makeDbWrap((cause) => new RecordTranslationMemoryDatabaseError({ cause }))

const members: MembersOverDatabase<typeof RecordTranslationMemoryRepository> = {
  read:
    (db, dialect) =>
    ({ tableName, recordId }) =>
      wrap(async () => {
        const memory = memoryOn(dialect)
        const rows = await db
          .select({
            fieldName: memory.fieldName,
            language: memory.language,
            sourceHash: memory.sourceHash,
            settingsHash: memory.settingsHash,
            valueHash: memory.valueHash,
          })
          .from(memory)
          .where(and(eq(memory.tableName, tableName), eq(memory.recordId, recordId)))
        return rows
      }),

  // One statement per run: each row is inserted, or replaces what the step
  // remembered of the same field and language.
  remember:
    (db, dialect) =>
    ({ tableName, recordId }, rows) =>
      wrap(async (): Promise<void> => {
        if (rows.length === 0) return
        const memory = memoryOn(dialect)
        await db
          .insert(memory)
          .values(rows.map((row) => ({ tableName, recordId, ...row })))
          .onConflictDoUpdate({
            target: [memory.tableName, memory.recordId, memory.fieldName, memory.language],
            set: {
              sourceHash: sql`excluded.source_hash`,
              settingsHash: sql`excluded.settings_hash`,
              valueHash: sql`excluded.value_hash`,
            },
          })
      }),
}

/**
 * Record Translation Memory Repository Implementation (Drizzle), over
 * `system.record_translations` on both dialects.
 */
export const RecordTranslationMemoryRepositoryLive = layerOverDatabase(
  RecordTranslationMemoryRepository,
  members
)
