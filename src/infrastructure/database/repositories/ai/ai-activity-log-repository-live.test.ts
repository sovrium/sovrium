/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The entry of a change a person confirmed in the chat, on SQLite: written for
 * her account as it stands when she confirms, whatever its address was when the
 * chat asked, and never for an account that is gone.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect, Layer } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { commitConfirmedMutation } from '@/application/use-cases/agents/chat-mutation'
import {
  consumeConfirmation,
  stashConfirmation,
} from '@/application/use-cases/agents/chat-pending-confirmations'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { ChatConfirmationsLive } from '@/infrastructure/ai/agents/chat-confirmations-live'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AiActivityLogRepositoryLive } from './ai-activity-log-repository-live'
import type { AiActivityLogRepository } from '@/application/ports/repositories/ai/ai-activity-log-repository'
import type { ChatConfirmations } from '@/application/ports/services/chat-confirmations'
import type { ApplyMutationInput } from '@/application/use-cases/agents/chat-mutation'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const tables = [{ name: 'quotes', fields: [{ name: 'title', type: 'single-line-text' }] }]

/** Mia asks the chat to delete quotes, from an account whose address is the first one. */
const asked = {
  intent: { kind: 'delete', table: 'quotes', filter: undefined },
  ...{ userId: 'mia', userRole: 'member', userGroups: [], userAccessRoles: [] },
  ...{ tables, app: { name: 'office', tables } as unknown as App },
} as unknown as ApplyMutationInput

let client: SqliteDatabase
let services: Layer.Layer<AiActivityLogRepository | ChatConfirmations>

beforeEach(() => {
  client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
     VALUES ('mia', 'Mia', 'mia@canal.example', 1, 0, 0)`
  )
  const database = { client: orm as unknown as PortableDb, dialect: dialectOf('sqlite') }
  services = Layer.merge(
    AiActivityLogRepositoryLive.pipe(Layer.provide(Layer.succeed(Database, database))),
    ChatConfirmationsLive
  )
})

/** The chat asks, `between` happens, she says yes: the entries of the change. */
const entriesAfter = async (between: () => void) => {
  const { confirmationToken } = await Effect.runPromise(
    stashConfirmation(asked, 'delete', []).pipe(Effect.provide(services))
  )
  between()
  const confirmed = Effect.gen(function* () {
    const kept = yield* consumeConfirmation(confirmationToken, 'mia')
    return kept === undefined ? undefined : yield* commitConfirmedMutation(kept)
  }).pipe(withinReach(NEUTRAL_REACH), Effect.provide(services))
  // The change reaches no record here, so nothing asks for the ports of a record write.
  const outcome = await Effect.runPromise(confirmed as unknown as Effect.Effect<unknown>)
  expect(outcome).toMatchObject({ status: 'applied' })
  return client.query('SELECT actor_name, user_email, action FROM system_ai_activity_logs').all()
}

const entryOf = (address: string) => ({
  ...{ actor_name: address, user_email: address },
  action: 'ai.chat.mutation',
})

describe('the entry of a change confirmed in the chat', () => {
  test('carries her address', async () => {
    expect(await entriesAfter(() => undefined)).toEqual([entryOf('mia@canal.example')])
  })

  test('is kept, with her new address, when she changed it before saying yes', async () => {
    const entries = await entriesAfter(() => {
      client.run("UPDATE auth_user SET email = 'mia@new.example' WHERE id = 'mia'")
    })
    expect(entries).toEqual([entryOf('mia@new.example')])
  })

  test('is hers when somebody else took her former address', async () => {
    const entries = await entriesAfter(() => {
      client.run("UPDATE auth_user SET email = 'mia@new.example' WHERE id = 'mia'")
      client.run(
        `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
         VALUES ('noe', 'Noe', 'mia@canal.example', 1, 0, 0)`
      )
    })
    expect(entries).toEqual([entryOf('mia@new.example')])
  })

  test('is not kept once her account is gone', async () => {
    const entries = await entriesAfter(() => {
      client.run("DELETE FROM auth_user WHERE id = 'mia'")
    })
    expect(entries).toEqual([])
  })
})
