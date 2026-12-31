/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fence of a journaled record write, with two runtimes on one database: the
 * write's own transaction checks that its run is still owned by the runtime
 * making it, so a runtime that lost the run (its hold lapsed and another closed
 * it) writes nothing for it, and learns it; the owner's write is made. Pinned on
 * a migrated in-memory SQLite database through both write transactions every
 * record write takes (`webhook-outbox-queries.ts`).
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect, Exit } from 'effect'
import { fencedBy, type RunWriteFenceShape } from '@/application/ports/contracts/run-write-fence'
import { DatabaseError } from '@/infrastructure/database'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  automationDefinitions,
  automationRuns,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  tryTransactionWithOutbox,
  withOutboxTransaction,
} from '@/infrastructure/webhooks/webhook-outbox-queries'
import { closeLapsedRuns } from './automation-run-sweeps'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** Two runtimes sharing the database: their names. */
const FIRST = '0123456789abcdef.00000000000000aa.0000000000000001'
const SECOND = '0123456789abcdef.00000000000000aa.0000000000000002'

let raw: ReturnType<typeof drizzle>
let database: TenantDatabase

beforeEach(async () => {
  raw = drizzle({ client: new SqliteDatabase(':memory:') })
  migrate(raw, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  database = {
    client: raw as unknown as PortableDb,
    dialect: beyondOrganizations(dialectOf('sqlite')),
  }
  await raw.insert(automationDefinitions).values({
    id: 'd-1',
    name: 'restock',
    trigger: { type: 'webhook' },
    actions: [],
  })
  await raw.insert(automationRuns).values({
    id: 'run-1',
    automationId: 'd-1',
    status: 'running',
    ownerServer: FIRST,
    leaseUntil: new Date(Date.now() - 60_000),
  })
})

/** A fence for `run-1` as the runtime `owner` holds it, and what it was told. */
const fenceOf = (owner: string) => {
  const told = { lost: 0 }
  const fence: RunWriteFenceShape = {
    runId: 'run-1',
    owner,
    noteLost: () => {
      told.lost += 1
    },
  }
  return { fence, told }
}

/** The record write the step makes: a row of another table, through each write transaction. */
const writes = {
  promise: (id: string) =>
    tryTransactionWithOutbox({
      author: undefined,
      database,
      transaction: async (tx) => {
        await (tx as unknown as typeof raw).insert(automationDefinitions).values({
          id,
          name: id,
          trigger: { type: 'webhook' },
          actions: [],
        })
        return id
      },
      changesOf: () => [],
      catch: (error) => error,
    }),
  effect: (id: string) =>
    withOutboxTransaction<string>(database, undefined, () => [])(
      (tx) =>
        Effect.tryPromise({
          try: async () => {
            await (tx as unknown as typeof raw).insert(automationDefinitions).values({
              id,
              name: id,
              trigger: { type: 'webhook' },
              actions: [],
            })
            return id
          },
          catch: (cause) => new DatabaseError('The step write failed', cause),
        }),
      (error) => error
    ),
} as const

const written = async (id: string) =>
  (await raw.select().from(automationDefinitions).where(eq(automationDefinitions.id, id))).length

describe('a fenced record write', () => {
  for (const [road, write] of Object.entries(writes)) {
    test(`(${road}) is made for the runtime that owns its run`, async () => {
      const { fence, told } = fenceOf(FIRST)
      const exit = await Effect.runPromiseExit(fencedBy(fence)(write(`${road}-owned`)))

      expect(Exit.isSuccess(exit)).toBe(true)
      expect(await written(`${road}-owned`)).toBe(1)
      expect(told.lost).toBe(0)
    })

    test(`(${road}) changes nothing for a runtime that does not own its run, and tells it`, async () => {
      const { fence, told } = fenceOf(SECOND)
      const exit = await Effect.runPromiseExit(fencedBy(fence)(write(`${road}-foreign`)))

      expect(Exit.isFailure(exit)).toBe(true)
      expect(await written(`${road}-foreign`)).toBe(0)
      expect(told.lost).toBe(1)
    })

    test(`(${road}) is refused to its owner once another runtime closed the run its hold lapsed on`, async () => {
      expect(
        (
          await closeLapsedRuns(database.client, {
            singleWriter: false,
            error: 'Interrupted',
            owner: SECOND,
          })
        ).map((run) => run.id)
      ).toEqual(['run-1'])

      const { fence, told } = fenceOf(FIRST)
      const exit = await Effect.runPromiseExit(fencedBy(fence)(write(`${road}-after-close`)))

      expect(Exit.isFailure(exit)).toBe(true)
      expect(await written(`${road}-after-close`)).toBe(0)
      expect(told.lost).toBe(1)
    })

    test(`(${road}) without a fence reads nothing of any run`, async () => {
      const exit = await Effect.runPromiseExit(write(`${road}-unfenced`))

      expect(Exit.isSuccess(exit)).toBe(true)
      expect(await written(`${road}-unfenced`)).toBe(1)
    })
  }
})
