/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the approval requests keep of a person once her account is erased, by the
 * erasure and by the pass that holds the same rule over the erasures of before.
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

interface SeededRequest {
  readonly id: string
  readonly status?: string
  readonly agent?: string
  readonly asker?: string
  readonly origin?: unknown
  readonly approvers?: unknown
  readonly organization?: string
}

export const requestErasureCases = (databaseOf: () => DatabaseService) => {
  const run = (query: ReturnType<typeof sql>) =>
    executeRawOn(databaseOf().dialect.kind, databaseOf().client, query)
  const requests = () => databaseOf().dialect.sql.systemTableRef('automation_approval_requests')
  const json = (value: unknown) =>
    value === undefined ? sql`NULL` : databaseOf().dialect.sql.bindJsonText(JSON.stringify(value))
  const at = () => databaseOf().dialect.sql.bindInstantIso(new Date(1000))

  const raise = (seeded: SeededRequest) =>
    run(
      sql`INSERT INTO ${requests()} (id, step_index, status, agent_name, requested_by_id, origin, approvers, action_payload, message, execution, created_at, responded_at, organization_id)
          VALUES (${seeded.id}, 0, ${seeded.status ?? 'approved'}, ${seeded.agent ?? null}, ${seeded.asker ?? null}, ${json(seeded.origin)}, ${json(seeded.approvers)},
            ${seeded.agent === undefined ? sql`NULL` : json({ to: seeded.id })}, 'said', ${json({ outcome: 'failed', message: 'said' })}, ${at()}, ${seeded.status === 'pending' ? sql`NULL` : at()}, ${seeded.organization ?? null})`
    )

  /** Each request as `<status> <what it holds> <when it was answered>`. */
  const calls = async () =>
    Object.fromEntries(
      (
        await run(
          sql`SELECT id, status, CASE WHEN action_payload IS NULL AND message IS NULL AND execution IS NULL THEN 'empty' ELSE 'whole' END AS holds,
                     CASE WHEN responded_at = ${at()} THEN 'as it was' WHEN responded_at IS NULL THEN 'never' ELSE 'now' END AS answered
              FROM ${requests()} ORDER BY id`
        )
      ).map((row) => [
        String(row['id']),
        `${String(row['status'])} ${String(row['holds'])} ${String(row['answered'])}`,
      ])
    )

  const approversOf = async (id: string): Promise<unknown> => {
    const [row] = await run(
      sql`SELECT CAST(approvers AS TEXT) AS approvers FROM ${requests()} WHERE id = ${id}`
    )
    return JSON.parse(String(row?.['approvers']))
  }

  const pass = async () => {
    const { holdErasuresOverRequests } = await import('./approval-request-erasure-sweep')
    await holdErasuresOverRequests(databaseOf())
  }

  const erase = async (userId: string, address: string) => {
    const { emptyCallsAskedBy, forgetApprover } = await import('./account-purge-held-calls')
    const on = { tx: databaseOf().client as never, dialect: databaseOf().dialect }
    await emptyCallsAskedBy(on, userId)
    await forgetApprover(on, userId, address)
  }

  const account = (id: string) =>
    run(
      sql`INSERT INTO ${databaseOf().dialect.sql.authTableRef('user')} (id, name, email, created_at, updated_at)
          VALUES (${id}, ${id}, ${`${id}@desk.example`}, ${at()}, ${at()})`
    )

  beforeEach(async () => {
    await run(sql`DELETE FROM ${requests()}`)
    await run(sql`DELETE FROM ${databaseOf().dialect.sql.authTableRef('user')}`)
    await account('noah')
  })

  test('an erasure empties every call she asked for, and closes only those that wait', async () => {
    await account('mia')
    const chat = { kind: 'chat' }
    await raise({ id: 'approved', agent: 'clerk', asker: 'mia', origin: chat })
    await raise({ id: 'expired', status: 'expired', agent: 'clerk', asker: 'mia', origin: chat })
    await raise({ id: 'noahs', agent: 'clerk', asker: 'noah', origin: chat })
    await raise({ id: 'step', asker: 'mia' })
    await raise({ id: 'waits', status: 'pending', agent: 'clerk', asker: 'mia', origin: chat })
    await erase('mia', MIA)
    expect(await calls()).toEqual({
      approved: 'approved empty as it was',
      expired: 'expired empty as it was',
      noahs: 'approved whole as it was',
      step: 'approved whole as it was',
      waits: 'rejected empty now',
    })
  })

  test('in every organisation she asked in, and nobody else’s in either', async () => {
    await account('mia')
    const chat = { kind: 'chat' }
    for (const organization of ['quay', 'mill']) {
      const held = { status: 'pending', agent: 'clerk', origin: chat, organization }
      await raise({ ...held, id: `mia-${organization}`, asker: 'mia' })
      await raise({ ...held, id: `noah-${organization}`, asker: 'noah' })
    }
    await erase('mia', MIA)
    await pass()
    expect(await calls()).toEqual({
      'mia-mill': 'rejected empty now',
      'mia-quay': 'rejected empty now',
      'noah-mill': 'pending whole never',
      'noah-quay': 'pending whole never',
    })
  })

  test('and takes her out of the approvers, under any address the request pinned to her', async () => {
    await account('mia')
    const pinned = {
      list: ['Old@desk.example', NOAH],
      accounts: { 'old@desk.example': 'mia', [NOAH]: 'noah' },
    }
    await raise({ id: 'before', approvers: pinned })
    await raise({
      id: 'alone',
      status: 'pending',
      approvers: { list: [MIA], accounts: { [MIA]: 'mia' } },
    })
    await raise({ id: 'unpinned', approvers: ['finance', MIA] })
    await raise({ id: 'others', approvers: { list: [MIA], accounts: { [MIA]: 'noah' } } })
    await raise({ id: 'longer', approvers: [`x${MIA}`] })
    await erase('mia', MIA)
    expect(await approversOf('before')).toEqual({
      list: ['deleted account', NOAH],
      accounts: { [NOAH]: 'noah' },
    })
    expect(await approversOf('alone')).toEqual({ list: ['deleted account'], accounts: {} })
    expect(await approversOf('unpinned')).toEqual(['finance', 'deleted account'])
    expect(await approversOf('others')).toEqual({ list: [MIA], accounts: { [MIA]: 'noah' } })
    expect(await approversOf('longer')).toEqual([`x${MIA}`])
  })

  test('a pass empties the decided calls of an asker nobody can name, and no other', async () => {
    await raise({ id: 'chat', agent: 'clerk', origin: { kind: 'chat' } })
    await raise({ id: 'execute', status: 'rejected', agent: 'clerk', origin: { kind: 'execute' } })
    await raise({ id: 'mail', agent: 'clerk', origin: { kind: 'mail' } })
    await raise({ id: 'noahs', agent: 'clerk', asker: 'noah', origin: { kind: 'chat' } })
    await raise({ id: 'schedule', agent: 'clerk', origin: { kind: 'schedule' } })
    await raise({ id: 'unsaid', agent: 'clerk' })
    await raise({ id: 'visitor', agent: 'clerk', origin: { kind: 'chat', visitor: true } })
    await raise({ id: 'waits', status: 'pending', agent: 'clerk', origin: { kind: 'chat' } })
    await pass()
    const after = await calls()
    expect(after).toEqual({
      chat: 'approved empty as it was',
      execute: 'rejected empty as it was',
      mail: 'approved whole as it was',
      noahs: 'approved whole as it was',
      schedule: 'approved whole as it was',
      unsaid: 'approved whole as it was',
      visitor: 'approved whole as it was',
      waits: 'pending whole never',
    })
    await pass()
    expect(await calls()).toEqual(after)
  })

  test('and the approvers whose account is gone, over more than one page', async () => {
    const ids = Array.from({ length: 1203 }, (_, index) => `r-${String(index).padStart(5, '0')}`)
    await run(
      sql`INSERT INTO ${requests()} (id, step_index, status, approvers, created_at) VALUES ${sql.join(
        ids.map(
          (id) =>
            sql`(${id}, 0, 'approved', ${json({ list: [NOAH], accounts: { [NOAH]: 'noah' } })}, ${at()})`
        ),
        sql`, `
      )}`
    )
    const gone = { list: [MIA, NOAH], accounts: { [MIA]: 'mia', [NOAH]: 'noah' } }
    for (const id of ['a-first', 'r-00700x', 'z-last']) await raise({ id, approvers: gone })
    await raise({ id: 'z-unpinned', approvers: [MIA] })
    await pass()
    for (const id of ['a-first', 'r-00700x', 'z-last'])
      expect(await approversOf(id)).toEqual({
        list: ['deleted account', NOAH],
        accounts: { [NOAH]: 'noah' },
      })
    expect(await approversOf('r-00001')).toEqual({ list: [NOAH], accounts: { [NOAH]: 'noah' } })
    expect(await approversOf('z-unpinned')).toEqual([MIA])
  })

  test('a database where no account is found is left as it is', async () => {
    await run(sql`DELETE FROM ${databaseOf().dialect.sql.authTableRef('user')}`)
    await raise({ id: 'chat', agent: 'clerk', origin: { kind: 'chat' } })
    await raise({ id: 'list', approvers: { list: [MIA], accounts: { [MIA]: 'mia' } } })
    await pass()
    expect((await calls())['chat']).toBe('approved whole as it was')
    expect(await approversOf('list')).toEqual({ list: [MIA], accounts: { [MIA]: 'mia' } })
  })
}
