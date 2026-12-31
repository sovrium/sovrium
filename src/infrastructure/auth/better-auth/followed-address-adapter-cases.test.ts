/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What names a person by her address alone follows her when the address changes, on every
 * road the library changes it by, all of them the adapter's `update`.
 *
 * This file only declares the cases. A test file per engine runs them, since the
 * modules under test pick their tables by dialect as they are imported.
 */

import { beforeEach, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const MIA = 'mia@desk.example'
const NOAH = 'noah@desk.example'
const MOVED = 'mia.garnier@studio.example'

export const followedAddressCases = (databaseOf: () => DatabaseService) => {
  const run = (query: ReturnType<typeof sql>) =>
    executeRawOn(databaseOf().dialect.kind, databaseOf().client, query)
  const users = () => databaseOf().dialect.sql.authTableRef('user')
  const activity = () => databaseOf().dialect.sql.systemTableRef('ai_activity_logs')
  const at = () => databaseOf().dialect.sql.bindInstantIso(new Date(1000))

  const account = (id: string, email: string) =>
    run(
      sql`INSERT INTO ${users()} (id, name, email, created_at, updated_at) VALUES (${id}, ${id}, ${email}, ${at()}, ${at()})`
    )
  const act = (id: string, actor: readonly [string, string], email: string | null) =>
    run(
      sql`INSERT INTO ${activity()} (id, actor_type, actor_name, action, user_email, created_at)
          VALUES (${id}, ${actor[0]}, ${actor[1]}, 'ai.chat.mutation', ${email}, ${at()})`
    )

  /** Each entry as `<actor> <address>`. */
  const entries = async () =>
    Object.fromEntries(
      (await run(sql`SELECT id, actor_name, user_email FROM ${activity()} ORDER BY id`)).map(
        (row) => [String(row['id']), `${String(row['actor_name'])} ${String(row['user_email'])}`]
      )
    )

  const change = async (
    where: { readonly field: string; readonly value: string },
    update: Readonly<Record<string, unknown>>
  ) => {
    const { buildAuthDatabaseAdapter } = await import('./auth-drizzle-adapter')
    const adapter = buildAuthDatabaseAdapter(databaseOf())({})
    return adapter.update<{ readonly email: string }>({
      model: 'user',
      where: [{ ...where, operator: 'eq', connector: 'AND' }],
      update: { ...update },
    })
  }

  beforeEach(async () => {
    await run(sql`DELETE FROM ${activity()}`)
    await run(sql`DELETE FROM ${users()}`)
    await account('mia', MIA)
    await account('noah', NOAH)
    await act('1-mia-changed', ['user', MIA], MIA)
    await act('2-mia-asked', ['user', 'mia'], null)
    await act('3-agent-for-mia', ['agent', 'clerk'], MIA)
    await act('4-agent-so-named', ['agent', MIA], NOAH)
    await act('5-noah-changed', ['user', NOAH], NOAH)
  })

  test('the activity written for her follows her to the new address, and nobody else’s does', async () => {
    expect((await change({ field: 'id', value: 'mia' }, { email: MOVED }))?.email).toBe(MOVED)
    expect(await entries()).toEqual({
      '1-mia-changed': `${MOVED} ${MOVED}`,
      '2-mia-asked': 'mia null',
      '3-agent-for-mia': `clerk ${MOVED}`,
      '4-agent-so-named': `${MIA} ${NOAH}`,
      '5-noah-changed': `${NOAH} ${NOAH}`,
    })
  })

  test('an account found by the address it leaves is followed too', async () => {
    await change({ field: 'email', value: MIA }, { email: MOVED, emailVerified: true })
    expect((await entries())['1-mia-changed']).toBe(`${MOVED} ${MOVED}`)
  })

  test('somebody who takes the address she left has none of her activity', async () => {
    await change({ field: 'id', value: 'mia' }, { email: MOVED })
    await change({ field: 'id', value: 'noah' }, { email: MIA })
    await change({ field: 'id', value: 'noah' }, { email: 'noah@studio.example' })
    expect((await entries())['1-mia-changed']).toBe(`${MOVED} ${MOVED}`)
  })

  test('a change the database refuses moves nothing, and any other write reads no activity', async () => {
    const before = await entries()
    await expect(change({ field: 'id', value: 'mia' }, { email: NOAH })).rejects.toThrow()
    await change({ field: 'id', value: 'mia' }, { name: 'Mia Garnier' })
    await change({ field: 'id', value: 'mia' }, { email: MIA })
    await change({ field: 'id', value: 'nobody' }, { email: MOVED })
    expect(await entries()).toEqual(before)
  })
}
