/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  userFavorites as favoritesPg,
  userRecentItems as recentPg,
} from '@/infrastructure/database/drizzle/schema/favorites'
import { userViewState as viewStatePg } from '@/infrastructure/database/drizzle/schema/view-state'
import {
  userFavorites as favoritesSqlite,
  userRecentItems as recentSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/favorites'
import { userViewState as viewStateSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/view-state'
import type { AccountEntityLists } from '@/application/ports/repositories/auth/account-repository'
import type { PortableDb } from '@/infrastructure/database'

/**
 * The favorites-and-recent half of the GDPR export: the caller's rows of
 * `system.user_favorites` she has not removed, and of `system.user_recent_items`
 * — both tables erasure hard-deletes with her account — and her kept grid
 * arrangements (`system.user_view_state`). Every column is named:
 * what she kept (type, table, id, time), never a copy of the entity. Values are
 * bound by Drizzle on SQLite and PostgreSQL alike.
 */

const favoritesOf = (db: PortableDb, userId: string) => {
  const favorites = resolveDialectSchema(favoritesPg, favoritesSqlite)
  return db
    .select({
      entityType: favorites.entityType,
      tableName: favorites.tableId,
      entityId: favorites.entityId,
      createdAt: favorites.createdAt,
    })
    .from(favorites)
    .where(and(eq(favorites.userId, userId), isNull(favorites.deletedAt)))
    .orderBy(desc(favorites.createdAt), desc(favorites.id))
}

const recentItemsOf = (db: PortableDb, userId: string) => {
  const recent = resolveDialectSchema(recentPg, recentSqlite)
  return db
    .select({
      entityType: recent.entityType,
      tableName: recent.tableId,
      entityId: recent.entityId,
      viewedAt: recent.viewedAt,
    })
    .from(recent)
    .where(eq(recent.userId, userId))
    .orderBy(desc(recent.viewedAt), desc(recent.id))
}

/** Her kept grid arrangements, in key order; a driver handing the JSON back as text is parsed. */
const viewStatesOf = async (db: PortableDb, userId: string) => {
  const viewState = resolveDialectSchema(viewStatePg, viewStateSqlite)
  const rows = await db
    .select({ key: viewState.viewKey, state: viewState.state, updatedAt: viewState.updatedAt })
    .from(viewState)
    .where(eq(viewState.userId, userId))
    .orderBy(asc(viewState.viewKey))
  return rows.map((row) => ({
    key: row.key,
    state: typeof row.state === 'string' ? (JSON.parse(row.state) as unknown) : row.state,
    updatedAt: new Date(row.updatedAt),
  }))
}

/**
 * Read the caller's favorites, recent items and kept grid arrangements, one query after the other, as
 * the export's other reads run. Rejects on a database error; the repository
 * wraps it.
 */
export const readEntityLists = async (
  db: PortableDb,
  userId: string
): Promise<AccountEntityLists> => ({
  favorites: await favoritesOf(db, userId),
  recentItems: await recentItemsOf(db, userId),
  viewStates: await viewStatesOf(db, userId),
})
