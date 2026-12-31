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
import { writeWhileAccountExists } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { templateRuns as templateRunsPg } from '@/infrastructure/database/drizzle/schema/template-runs'
import { templateRuns as templateRunsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/template-runs'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type { TemplateRunSlot } from '@/application/ports/repositories/tables/template-run-repository'

/**
 * The repeat ledger on whichever dialect is live (`system.template_runs` on
 * PostgreSQL, `system_template_runs` on SQLite). The unique index on
 * `(table_name, template_name, scheduled_at, organization_id)` is the guard: a
 * second claim of a slot in one organisation inserts nothing, whether it races the first or comes after a restart.
 */
const templateRuns = resolveDialectSchema(templateRunsPg, templateRunsSqlite)

const failed = (cause: unknown) => new DatabaseError('Template run ledger failed', cause)

const wrap = makeDbWrap(failed)

/** The row of one slot. */
const slotIs = (slot: TemplateRunSlot) =>
  and(
    eq(templateRuns.tableName, slot.tableName),
    eq(templateRuns.templateName, slot.templateName),
    eq(templateRuns.scheduledAt, slot.scheduledAt),
    slot.organizationId === undefined
      ? undefined
      : eq(templateRuns.organizationId, slot.organizationId)
  )

export const TemplateRunRepositoryLive = Layer.effect(
  TemplateRunRepository,
  Effect.map(Database, ({ client: db, dialect }) =>
    TemplateRunRepository.of({
      claim: (slot) =>
        writeWhileAccountExists(
          { client: db, dialect, organization: slot.organizationId },
          undefined,
          (held) =>
            held
              .insert(templateRuns)
              .values({ ...slot })
              .onConflictDoNothing()
              .returning({ tableName: templateRuns.tableName }),
          failed
        ).pipe(Effect.map((landed) => landed.length === 1)),
      attach: (slot) =>
        wrap(() =>
          db.update(templateRuns).set({ recordId: slot.recordId }).where(slotIs(slot))
        ).pipe(Effect.asVoid),
    })
  )
)
