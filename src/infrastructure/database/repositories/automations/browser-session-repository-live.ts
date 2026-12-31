/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq } from 'drizzle-orm'
import {
  BrowserSessionDatabaseError,
  BrowserSessionRepository,
} from '@/application/ports/repositories/automations/browser-session-repository'
import { decryptToken, encryptToken } from '@/infrastructure/crypto/token-encrypt'
import { writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { browserSessions as browserSessionsPg } from '@/infrastructure/database/drizzle/schema/browser-session'
import { browserSessions as browserSessionsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/browser-session'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import {
  organizationOfOwnedRow,
  ownedWhereFiled,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { logError } from '@/infrastructure/logging/logger'

const browserSessions = resolveDialectSchema(browserSessionsPg, browserSessionsSqlite)

const failed = (cause: unknown) => new BrowserSessionDatabaseError({ cause })

const wrap = makeDbWrap(failed)

/**
 * The jar, opened — or `undefined` for one this key cannot open (the instance
 * key changed): the run then starts signed out, as with no stored session. The
 * failure is logged with its cause and the session's name, so a sign-in that
 * keeps coming back is traced to the key rather than to the site.
 */
const openJar = (name: string, sealed: string): string | undefined => {
  try {
    return decryptToken(sealed)
  } catch (error) {
    logError(
      `[browser] the stored session '${name}' could not be opened (was the instance key changed?); the run starts signed out`,
      error
    )
    return undefined
  }
}

const members: MembersWithinBoundary<typeof BrowserSessionRepository> = {
  load: (db, dialect) => (name) =>
    wrap(async () => {
      const rows = await db
        .select({ jar: browserSessions.jar })
        .from(browserSessions)
        .where(
          and(
            eq(browserSessions.name, name),
            ownedWhereFiled(dialect, browserSessions.organizationId)
          )
        )
        .limit(1)
      const sealed = rows[0]?.jar
      return sealed === undefined ? undefined : openJar(name, sealed)
    }),

  save: (db, dialect) => (name, jar) =>
    writeWhileOrganizationOpen(
      { client: db, dialect },
      async (held) => {
        const sealed = encryptToken(jar)
        await held
          .insert(browserSessions)
          .values({ ...organizationOfOwnedRow(dialect), name, jar: sealed, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: dialect.sql.organizationKeyTarget(
              [browserSessions.name],
              browserSessions.organizationId
            ),
            set: { jar: sealed, updatedAt: new Date() },
          })
      },
      failed
    ),
}

/**
 * Browser Session Repository Implementation (Drizzle).
 *
 * Seals on write, opens on read (`crypto/token-encrypt.ts`, AES-256-GCM under
 * the instance key): the `jar` column never holds a readable cookie. A save is
 * one INSERT … ON CONFLICT DO UPDATE on the session name and its organisation.
 */
export const BrowserSessionRepositoryLive = layerWithinOrganization(
  BrowserSessionRepository,
  members
)
