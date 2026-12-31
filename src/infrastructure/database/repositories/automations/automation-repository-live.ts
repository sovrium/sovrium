/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eq } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  AutomationDatabaseError,
  AutomationRepository,
} from '@/application/ports/repositories/automations/automation-repository'
import {
  forgetDefinitionName,
  rememberDefinitionName,
} from '@/infrastructure/database/automation-definition-names'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { automationDefinitions as automationDefinitionsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationDefinitions as automationDefinitionsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Dialect-aware schema object for `system.automation_definitions`. See
 * `resolveDialectSchema` for the why and the rules — every PG-typed Drizzle
 * import in this directory follows the same pattern.
 */
const automationDefinitions = resolveDialectSchema(
  automationDefinitionsPg,
  automationDefinitionsSqlite
)

/** Wrap a DB promise, adapting failures to AutomationDatabaseError. */
const wrap = makeDbWrap((cause) => new AutomationDatabaseError({ cause }))

/** `row`, its name noted for the run writes of `db` (`automation-definition-names.ts`). */
const named = <A extends Record<string, unknown> | undefined>(db: PortableDb, row: A): A => {
  if (row !== undefined && typeof row['id'] === 'string') {
    rememberDefinitionName(db, row['id'], row['name'] as string | undefined)
  }
  return row
}

/** Nothing kept, nothing to forget. */
const forgetNothing = (): Effect.Effect<void> => Effect.void

const members: MembersOverDatabase<typeof AutomationRepository> = {
  findById: (db) => (id) =>
    wrap(async () => {
      const rows = await db
        .select()
        .from(automationDefinitions)
        .where(eq(automationDefinitions.id, id))
        .limit(1)
      return rows[0] as Record<string, unknown> | undefined
    }),

  findByName: (db) => (name) =>
    wrap(async () => {
      const rows = await db
        .select()
        .from(automationDefinitions)
        .where(eq(automationDefinitions.name, name))
        .limit(1)
      return named(db, rows[0] as Record<string, unknown> | undefined)
    }),

  list: (db) =>
    wrap(async () => {
      const rows = await db.select().from(automationDefinitions)
      return rows as readonly Record<string, unknown>[]
    }),

  // The name is unique: simultaneous first runs all insert, one row lands, and every other
  // caller reads that row back, so an automation never gets a second definition.
  create: (db) => (definition) =>
    wrap(async () => {
      const [row] = await db
        .insert(automationDefinitions)
        .values({
          name: definition.name,
          trigger: definition.trigger,
          actions: definition.actions,
          enabled: definition.enabled ?? true,
        })
        .onConflictDoNothing({ target: automationDefinitions.name })
        .returning()
      if (row !== undefined) return named(db, row as Record<string, unknown>)
      const [existing] = await db
        .select()
        .from(automationDefinitions)
        .where(eq(automationDefinitions.name, definition.name))
        .limit(1)
      if (existing === undefined) throw new Error(`no definition row for ${definition.name}`)
      return named(db, existing as Record<string, unknown>)
    }),

  update: (db) => (id, data) =>
    wrap(async () => {
      forgetDefinitionName(db, id)
      const [row] = await db
        .update(automationDefinitions)
        .set(data)
        .where(eq(automationDefinitions.id, id))
        .returning()
      return row as Record<string, unknown>
    }),

  delete: (db) => (id) =>
    wrap(async () => {
      forgetDefinitionName(db, id)
      await db.delete(automationDefinitions).where(eq(automationDefinitions.id, id))
    }),

  // The table itself keeps nothing to forget: the memo below does.
  forgetName: () => forgetNothing,
}

/**
 * Automation Repository Implementation (Drizzle).
 *
 * Backs `system.automation_definitions` — the catalogue of automations the
 * runtime knows about. Currently the only writer; the runtime lazily
 * upserts a row on first webhook trigger via `findByName` then `create` if
 * absent (see `run-automation.ts`). All FK-bearing tables (`automation_runs`,
 * `automation_state`, `automation_run_steps`, etc.) join back here by `id`.
 */
export const AutomationRepositoryOverDatabase = layerOverDatabase(AutomationRepository, members)

/**
 * `repository`, its definitions looked up by name once: the row read or
 * created is kept and handed back to every later lookup of that name, so a
 * run no longer reads the definitions table to learn its automation's id.
 *
 * Keyed by name within ONE server runtime: the memo is built with the
 * runtime's layer (one app, one database) and goes with it, so a boot or a
 * reload that restarts the server starts empty, and another server in the
 * process never reads it. Every write through the repository voids it: a
 * definition updated or deleted is dropped (by id, whatever its name), so the
 * next lookup reads the table again. Nothing else in the engine writes the
 * table while a server runs; a row deleted outside it is dropped from the memo
 * once a run insert is refused on its id (`forgetName`).
 */
export const withDefinitionMemo = (
  repository: AutomationRepository['Service']
): AutomationRepository['Service'] => {
  const byName = new Map<string, Record<string, unknown>>()
  const forgetId = (id: string) =>
    Effect.sync(() =>
      [...byName].forEach(([name, row]) => {
        if (row['id'] === id) byName.delete(name)
      })
    )
  return {
    ...repository,
    // Judged when the lookup runs, not when it is built.
    findByName: (name) =>
      Effect.suspend(() => {
        const known = byName.get(name)
        if (known !== undefined) return Effect.succeed(known)
        return Effect.tap(repository.findByName(name), (row) =>
          Effect.sync(() => {
            if (row !== undefined) byName.set(name, row)
          })
        )
      }),
    create: (definition) =>
      Effect.tap(repository.create(definition), (row) =>
        Effect.sync(() => byName.set(definition.name, row))
      ),
    update: (id, data) => Effect.ensuring(repository.update(id, data), forgetId(id)),
    delete: (id) => Effect.ensuring(repository.delete(id), forgetId(id)),
    // A definition deleted outside the engine (a restore, hand SQL): a run insert refused
    // on its id drops it, and the next lookup reads the table again.
    forgetName: (name) =>
      Effect.sync(() => {
        byName.delete(name)
      }),
  }
}

/** The definitions repository of a server runtime, each definition looked up once (see above). */
export const AutomationRepositoryLive = Layer.effect(
  AutomationRepository,
  Effect.map(AutomationRepository, withDefinitionMemo)
).pipe(Layer.provide(AutomationRepositoryOverDatabase))
