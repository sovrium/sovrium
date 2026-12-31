/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { heldRunMembers } from './automation-held-run-repository-live'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** A migrated in-memory SQLite: two held runs of a burst, its request on the first. */
const burst = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES
       ('run-1', 'a1', 'held', 0), ('run-2', 'a1', 'held', 1)`
  )
  client.run(
    `INSERT INTO system_automation_approval_requests (id, run_id, step_index, status, created_at)
     VALUES ('q1', 'run-1', -1, 'pending', 0)`
  )
  return { client, db: orm as unknown as PortableDb }
}

const sqlite = dialectOf('sqlite')

/** The runtime releasing the runs. */
const OWNER = { name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa' }

const requestStatus = (client: SqliteDatabase) =>
  client.query(`SELECT status FROM system_automation_approval_requests WHERE id = 'q1'`).get()

describe('the burst request follows its first held run', () => {
  test('released from the shell, the first run leaves its request cancelled', async () => {
    const { client, db } = burst()
    expect(await Effect.runPromise(heldRunMembers.claimHeldRun(db, sqlite, OWNER)('run-2'))).toBe(
      true
    )
    expect(requestStatus(client)).toEqual({ status: 'pending' })
    expect(await Effect.runPromise(heldRunMembers.claimHeldRun(db, sqlite, OWNER)('run-1'))).toBe(
      true
    )
    expect(requestStatus(client)).toEqual({ status: 'cancelled' })
  })

  test('a request already decided stays as decided when its run is released', async () => {
    const { client, db } = burst()
    client.run(`UPDATE system_automation_approval_requests SET status = 'approved'`)
    await Effect.runPromise(heldRunMembers.claimHeldRun(db, sqlite, OWNER)('run-1'))
    expect(requestStatus(client)).toEqual({ status: 'approved' })
  })

  test('a discard cancels it too', async () => {
    const { client, db } = burst()
    await Effect.runPromise(
      heldRunMembers.discardHeldRun(db, sqlite, OWNER)({ id: 'run-1', error: 'Discarded' })
    )
    expect(requestStatus(client)).toEqual({ status: 'cancelled' })
  })
})

/** Three starts of Quartzite, the last held, one held of Feldspar, one of no organisation. */
const shop = () => {
  const client = new SqliteDatabase(':memory:')
  const statements: string[] = []
  const orm = drizzle({
    client,
    logger: { logQuery: (query) => void statements.push(query) },
  })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at, organization_id) VALUES
         ('q-1', 'a1', 'success', 1, 'quartzite'), ('q-2', 'a1', 'success', 2, 'quartzite'),
         ('q-3', 'a1', 'held', 3, 'quartzite'), ('f-1', 'a1', 'held', 4, 'feldspar'),
         ('n-1', 'a1', 'held', 5, NULL)`
  )
  statements.length = 0
  const db = orm as unknown as PortableDb
  return {
    statements,
    counted: (reach: OrganizationReach) =>
      Effect.runPromise(
        heldRunMembers
          .countStartsSince(
            db,
            sqlite,
            OWNER
          )({ automationId: 'a1', since: new Date(0) })
          .pipe(withinReach(reach))
      ),
    held: async (reach: OrganizationReach, ofOneBurst?: true) => {
      const rows = await Effect.runPromise(
        heldRunMembers
          .listHeldRuns(
            db,
            sqlite,
            OWNER
          )({
            automationId: 'a1',
            limit: 10,
            ...(ofOneBurst === undefined ? {} : { ofOneBurst }),
          })
          .pipe(withinReach(reach))
      )
      return rows.map((row) => row.id)
    },
  }
}

describe('what is held together', () => {
  const app = { name: 'print-shop', auth: { organizations: {} }, tables: [] } as unknown as App
  const inside = (id: string) => reachOfOrganization(app, { id })

  test('each organisation counts its own starts, and those of none count together', async () => {
    const { counted } = shop()
    expect(await counted(inside('quartzite'))).toEqual({ started: 3, held: 1 })
    expect(await counted(inside('feldspar'))).toEqual({ started: 1, held: 1 })
    expect(await counted(reachOfNobody(app))).toEqual({ started: 1, held: 1 })
  })

  test('a burst settles the runs held with it; the shell takes them all', async () => {
    const { held } = shop()
    expect(await held(inside('quartzite'), true)).toEqual(['q-3'])
    expect(await held(reachOfNobody(app), true)).toEqual(['n-1'])
    expect(await held(reachOfNobody(app))).toEqual(['q-3', 'f-1', 'n-1'])
  })

  test('an app serving no organisations counts and lists them all, in statements naming none', async () => {
    const { counted, held, statements } = shop()
    expect(await counted(NEUTRAL_REACH)).toEqual({ started: 5, held: 3 })
    expect(await held(NEUTRAL_REACH, true)).toEqual(['q-3', 'f-1', 'n-1'])
    expect(statements).toHaveLength(2)
    expect(statements.join(' ')).not.toContain('organization_id')
  })
})
