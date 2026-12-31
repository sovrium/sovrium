/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  AiActivityLogDatabaseError,
  AiActivityLogRepository,
  type AiActivityLogRow,
} from '@/application/ports/repositories/ai/ai-activity-log-repository'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import { holdAddressOf, holdNamedPeople } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { aiActivityLogs as aiActivityLogsPg } from '@/infrastructure/database/drizzle/schema/ai'
import { aiActivityLogs as aiActivityLogsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai'
import { holdOrganization } from '@/infrastructure/database/organizations/organization-hold'
import { organizationOfOwnedRow } from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { TransactionOn } from '@/infrastructure/database/drizzle/layer'

const aiActivityLogs = resolveDialectSchema(aiActivityLogsPg, aiActivityLogsSqlite)

/** The actor of an exchange nobody signed in for. */
const ANONYMOUS = 'anonymous'

/** The people an entry names: who asked, by id, and the address (or the id) kept beside it. */
const peopleNamedBy = (row: AiActivityLogRow): readonly string[] =>
  [row.actorType === 'user' ? row.actorName : undefined, row.userEmail].filter(isPerson)

/** Whether `name` stands for a person's account, not for a visitor or the engine. */
const isPerson = (name: string | undefined): name is string =>
  resolveActorUserId(name) !== undefined && name !== ANONYMOUS

/**
 * Who `row` names, each held until the transaction ends: the account it is about
 * by the address that account has now, else the names it was given. `undefined`
 * when one of them is gone: an entry about someone whose account is gone is not
 * kept.
 */
const heldActorOf = async (on: TransactionOn, row: AiActivityLogRow) => {
  if (isPerson(row.account)) {
    const address = await holdAddressOf(on, row.account)
    return address === undefined ? undefined : { actorName: address, userEmail: address }
  }
  const { actorName, userEmail } = row
  return (await holdNamedPeople(on, peopleNamedBy(row))) ? { actorName, userEmail } : undefined
}

const members: MembersWithinBoundary<typeof AiActivityLogRepository> = {
  append: (db, dialect) => (row) =>
    withPromiseTransaction(
      db,
      async (tx) => {
        const actor = await heldActorOf({ tx, dialect }, row)
        if (actor === undefined) return
        await holdOrganization(tx, dialect)
        await tx.insert(aiActivityLogs).values({
          ...organizationOfOwnedRow(dialect),
          actorType: row.actorType,
          actorName: actor.actorName,
          action: row.action,
          targetTable: row.targetTable,
          userEmail: actor.userEmail,
          surface: row.surface,
        })
      },
      (cause) => new AiActivityLogDatabaseError({ cause })
    ),
}

/**
 * AI Activity Log Repository Implementation (Drizzle).
 *
 * Persists the AI-interaction monitoring feed to `system.ai_activity_logs`
 * via the Drizzle query builder (type-safe, SQL-injection-proof).
 *
 * Discipline: the caller (`record-ai-activity` use-case fronted by the
 * presentation activity-log helpers) keeps every write best-effort — a
 * logging failure must never break the agent runtime or a chat turn. The
 * swallow happens at the call site via `Effect.either`; this repository
 * surfaces failures honestly as `AiActivityLogDatabaseError`.
 */
export const AiActivityLogRepositoryLive = layerWithinOrganization(AiActivityLogRepository, members)
