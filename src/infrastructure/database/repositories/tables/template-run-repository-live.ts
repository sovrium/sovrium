/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { TemplateRunRepository } from '@/application/ports/repositories/tables/template-run-repository'
import { DatabaseError } from '@/domain/errors'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { templateRuns as templateRunsPg } from '@/infrastructure/database/drizzle/schema/template-runs'
import { templateRuns as templateRunsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/template-runs'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type { TemplateRunSlot } from '@/application/ports/repositories/tables/template-run-repository'

/**
 * The repeat ledger on whichever dialect is live (`system.template_runs` on
 * PostgreSQL, `system_template_runs` on SQLite). The unique index on
 * `(table_name, template_name, scheduled_at)` is the guard: a second claim of
 * a slot inserts nothing, whether it races the first or comes after a restart.
 */
const templateRuns = resolveDialectSchema(templateRunsPg, templateRunsSqlite)

const wrap = makeDbWrap((cause) => new DatabaseError('Template run ledger failed', cause))

/** The row of one slot. */
const slotIs = (slot: TemplateRunSlot) =>
  and(
    eq(templateRuns.tableName, slot.tableName),
    eq(templateRuns.templateName, slot.templateName),
    eq(templateRuns.scheduledAt, slot.scheduledAt)
  )

export const TemplateRunRepositoryLive = Layer.effect(
  TemplateRunRepository,
  Effect.map(Database, ({ client: db }) =>
    TemplateRunRepository.of({
      claim: (slot) =>
        wrap(() =>
          db
            .insert(templateRuns)
            .values({ ...slot })
            .onConflictDoNothing()
            .returning({ tableName: templateRuns.tableName })
        ).pipe(Effect.map((landed) => landed.length === 1)),
      attach: (slot) =>
        wrap(() =>
          db.update(templateRuns).set({ recordId: slot.recordId }).where(slotIs(slot))
        ).pipe(Effect.asVoid),
    })
  )
)
