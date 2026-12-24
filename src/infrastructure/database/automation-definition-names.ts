/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The name of each automation definition a database client has handed back,
 * by id, so a run's writes hand back their run with its automation's name
 * without reading the definitions table on every write.
 *
 * Keyed by the client first (one per database the process opened), then by
 * the definition's id: a UUID minted when the row was created, never reused,
 * and never renamed by the engine. A definition updated or deleted through the
 * definitions repository is forgotten (`forgetDefinitionName`), so the next
 * write reads its name again.
 */

import { eq } from 'drizzle-orm'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { automationDefinitions as automationDefinitionsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationDefinitions as automationDefinitionsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const automationDefinitions = resolveDialectSchema(
  automationDefinitionsPg,
  automationDefinitionsSqlite
)

/** Per database client, the names its definitions were read with, by id. */
const namesByClient = new WeakMap<object, Map<string, string>>()

/** The names `client` has handed back so far, by definition id. */
export const definitionNamesOf = (client: object): Map<string, string> => {
  const known = namesByClient.get(client)
  if (known !== undefined) return known
  const names = new Map<string, string>()
  namesByClient.set(client, names)
  return names
}

/** Note the name `client` handed back for `automationId`. */
export const rememberDefinitionName = (
  client: object,
  automationId: string,
  name: string | null | undefined
): void => {
  if (typeof name === 'string' && name !== '') definitionNamesOf(client).set(automationId, name)
}

/** Forget a definition `client` updated or deleted: its next write reads the name again. */
export const forgetDefinitionName = (client: object, automationId: string): void => {
  definitionNamesOf(client).delete(automationId)
}

/**
 * The name of `automationId`'s definition: the one `client` already handed
 * back, or else read once through `db` (the client or one of its
 * transactions) and kept. `''` when no definition holds the id.
 */
export const definitionNameOf = async (
  client: object,
  db: PortableDb,
  automationId: string
): Promise<string> => {
  const known = definitionNamesOf(client).get(automationId)
  if (known !== undefined) return known
  const [row] = await db
    .select({ name: automationDefinitions.name })
    .from(automationDefinitions)
    .where(eq(automationDefinitions.id, automationId))
    .limit(1)
  rememberDefinitionName(client, automationId, row?.name)
  return row?.name ?? ''
}
