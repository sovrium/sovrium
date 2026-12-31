/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs a received message led to are found and deleted by one function,
 * whichever run started them and however they are recorded, and what a stop
 * leaves behind is found again by the next pass.
 *
 * This file only declares the cases. A test file per engine runs them, since the
 * modules under test pick their tables by dialect as they are imported.
 */

import { beforeEach, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** The modules under test, imported once the engine is known. */
const underTest = async () => ({
  ...(await import('./mail-led-runs')),
  ...(await import('./mail-led-runs-left')),
  ...(await import('./account-purge-inbound-emails')),
  ...(await import('./automation-run-park')),
})

const DAY = 24 * 60 * 60 * 1000
const CAMILLE = 'camille@client.example'
const LUCAS = 'lucas@client.example'

interface SeededRun {
  /** The run its message started, as a run recorded today names it. */
  readonly led?: string
  /** The root of its mail chain, as every run of a mail chain names it. */
  readonly root?: string
  readonly relay?: string
  readonly from?: string
  readonly messageId?: string
  readonly status?: string
  readonly ageDays?: number
}

/** Before when a message is past its retention, `days` for the automation `inbox`. */
const past = (days = 30) => ({
  byAutomation: new Map([['inbox', new Date(Date.now() - days * DAY)]]),
  otherwise: new Date(Date.now() - 30 * DAY),
})

export const mailLedRunCases = (databaseOf: () => DatabaseService) => {
  const run = (query: ReturnType<typeof sql>) =>
    executeRawOn(databaseOf().dialect.kind, databaseOf().client, query)
  const table = (name: string) => databaseOf().dialect.sql.systemTableRef(name)
  const json = (value: unknown) => databaseOf().dialect.sql.bindJsonb(value)
  const daysAgo = (days: number) => {
    const at = Date.now() - days * DAY
    return databaseOf().dialect.kind === 'sqlite' ? at : new Date(at).toISOString()
  }

  /** A run of the automation `inbox`, as the options of {@link SeededRun} record it. */
  const rowOf = (id: string, seeded: SeededRun) =>
    sql`(${id}, 'a1', ${seeded.status ?? 'completed'},
      ${seeded.root === undefined ? null : 'mail'}, ${seeded.root ?? null}, ${seeded.led ?? null},
      ${seeded.relay === undefined ? null : json({ run: seeded.relay })},
      ${json({ messageId: seeded.messageId, from: { address: seeded.from } })},
      ${daysAgo(seeded.ageDays ?? 0)})`
  const seedAll = (runs: readonly (readonly [string, SeededRun])[]) =>
    run(
      sql`INSERT INTO ${table('automation_runs')}
            (id, automation_id, status, origin, root_run_id, message_run_id, relay, trigger_data, created_at)
          VALUES ${sql.join(
            runs.map(([id, seeded]) => rowOf(id, seeded)),
            sql`, `
          )}`
    )
  const seed = (id: string, seeded: SeededRun = {}) => seedAll([[id, seeded]])
  const message = (id: string, from: string, runId: string | null, ageDays = 0) =>
    run(
      sql`INSERT INTO ${table('inbound_emails')}
            (id, automation_name, source, message_id, thread_id, from_address, subject, size_bytes, status, run_id, received_at)
          VALUES (${id}, 'inbox', 'webhook', ${id}, ${id}, ${from}, 'Oven', 1, 'started', ${runId}, ${daysAgo(ageDays)})`
    )
  const left = async () =>
    (await run(sql`SELECT id FROM ${table('automation_runs')} ORDER BY id`)).map((row) =>
      String(row['id'])
    )
  /** What the sweep of received email deletes once the expired messages went. */
  const sweepWhatIsLeft = async (days?: number) => {
    const { deleteRunsLedBy, runsWhoseMessageLeft } = await underTest()
    return deleteRunsLedBy(databaseOf(), await runsWhoseMessageLeft(databaseOf(), past(days)))
  }

  beforeEach(async () => {
    await run(sql`DELETE FROM ${table('automation_runs')}`)
    await run(sql`DELETE FROM ${table('inbound_emails')}`)
  })

  test('every run the message led to goes, those recorded before the link included', async () => {
    const { deleteRunsLedBy, runsReceivedFrom } = await underTest()
    await message('m1', CAMILLE, 'first')
    await seed('first', { root: 'first', from: CAMILLE, messageId: 'm1' })
    await seed('again', { root: 'again', led: 'first', from: CAMILLE, messageId: 'm1' })
    await seed('on-record', { led: 'first' })
    // Recorded before the link: by the chain's root, by the relay, and by what a copy starts from.
    await seed('called', { root: 'first' })
    await seed('handler', { relay: 'called' })
    await seed('handler-of-handler', { relay: 'handler' })
    await seed('old-copy', { root: 'old-copy', from: 'Camille@Client.example', messageId: 'm1' })
    await seed('called-by-copy', { root: 'old-copy' })
    // Another sender's, one a webhook started that names her, and one that did.
    await message('m2', LUCAS, 'other')
    await seed('other', { root: 'other', from: LUCAS, messageId: 'm2' })
    await seed('other-called', { root: 'other', led: 'other' })
    await seed('webhook', { from: CAMILLE })
    await seed('webhook-handler', { relay: 'webhook' })

    const database = databaseOf()
    expect(await deleteRunsLedBy(database, await runsReceivedFrom(database, CAMILLE))).toBe(8)
    expect(await left()).toEqual(['other', 'other-called', 'webhook', 'webhook-handler'])
    expect(await deleteRunsLedBy(database, await runsReceivedFrom(database, CAMILLE))).toBe(0)
  })

  test('an expired message goes with its copies; another message of the sender keeps its runs', async () => {
    const { deleteRunsLedBy, runsReceivedAs } = await underTest()
    await seed('first', { root: 'first', from: CAMILLE, messageId: 'm1' })
    await seed('old-copy', { root: 'old-copy', from: CAMILLE, messageId: 'm1' })
    await seed('recent', { root: 'recent', from: CAMILLE, messageId: 'm2' })
    const database = databaseOf()
    const received = await runsReceivedAs(database, [
      { automationName: 'inbox', messageId: 'm1', runId: 'first' },
      { automationName: 'elsewhere', messageId: 'm2', runId: undefined },
    ])
    expect(await deleteRunsLedBy(database, received)).toBe(2)
    expect(await left()).toEqual(['recent'])
    expect(await runsReceivedAs(database, [])).toEqual([])
  })

  test('more runs than one statement or one page takes all go', async () => {
    const { deleteRunsLedBy, runsReceivedFrom } = await underTest()
    const many = Array.from({ length: 620 }, (_, at) => `first-${String(at).padStart(4, '0')}`)
    await seedAll(many.map((id) => [id, { root: id, from: CAMILLE, messageId: id }]))
    await seedAll(many.map((id) => [`${id}-called`, { led: id }]))
    const database = databaseOf()
    expect(await deleteRunsLedBy(database, await runsReceivedFrom(database, CAMILLE))).toBe(1240)
    expect(await left()).toEqual([])
  })

  test('a run whose message is kept stays, whatever its age', async () => {
    await message('m1', CAMILLE, 'first')
    await seed('first', { root: 'first', messageId: 'm1', ageDays: 80 })
    await seed('called', { led: 'first', ageDays: 80 })
    // Started again, and its message known by its id alone.
    await seed('old-copy', { root: 'old-copy', messageId: 'm1', ageDays: 80 })
    expect(await sweepWhatIsLeft()).toBe(0)
    expect(await left()).toEqual(['called', 'first', 'old-copy'])
  })

  test('a run started by a run that has left goes, at any depth', async () => {
    await seed('late', { led: 'gone' })
    await seed('late-handler', { relay: 'late' })
    await seed('called', { root: 'gone-before-the-link' })
    await seed('webhook')
    expect(await sweepWhatIsLeft()).toBe(3)
    expect(await left()).toEqual(['webhook'])
  })

  test('a run that stayed without its message goes past its automation’s retention', async () => {
    await seed('copy', { root: 'copy', messageId: 'm1', ageDays: 8 })
    await seed('called', { root: 'copy' })
    await seed('recent', { root: 'recent', messageId: 'm2', ageDays: 2 })
    expect(await sweepWhatIsLeft(10)).toBe(0)
    expect(await sweepWhatIsLeft(7)).toBe(2)
    expect(await left()).toEqual(['recent'])
  })

  test('while a message is being received, a run it cannot name yet is not judged', async () => {
    await message('m1', CAMILLE, null)
    await seed('called', { led: 'starting' })
    expect(await sweepWhatIsLeft()).toBe(0)
    await run(sql`DELETE FROM ${table('inbound_emails')}`)
    expect(await sweepWhatIsLeft()).toBe(1)
  })

  test('an erasure that stops once committed lets no run go on, and leaves a line for each run to delete', async () => {
    const {
      claimDelayedRun,
      deleteReceivedRuns,
      leaveReceivedRuns,
      listDueDelayedRuns,
      receivedRunsOf,
      runsReceivedAs,
    } = await underTest()
    const database = databaseOf()
    const { dialect } = database
    await run(sql`DELETE FROM ${dialect.sql.authTableRef('user')}`)
    await run(
      sql`INSERT INTO ${dialect.sql.authTableRef('user')} (id, name, email, email_verified, created_at, updated_at)
          VALUES ('camille', 'Camille', 'Camille@client.example', ${dialect.kind === 'sqlite' ? 1 : true}, ${daysAgo(1)}, ${daysAgo(1)})`
    )
    await message('m1', CAMILLE, 'first')
    await seed('first', { root: 'first', from: CAMILLE, messageId: 'm1' })
    await run(
      sql`INSERT INTO ${table('automation_runs')} (id, automation_id, status, resume_at, created_at)
          VALUES ('unrelated', 'a1', 'waiting-delay', ${daysAgo(1)}, ${daysAgo(1)})`
    )
    await seed('waiting', { led: 'first', status: 'waiting-delay' })
    await seed('asking', { led: 'first', status: 'waiting-approval' })
    await seed('done', { led: 'first' })
    await run(
      sql`UPDATE ${table('automation_runs')} SET resume_at = ${daysAgo(1)} WHERE id = 'waiting'`
    )
    await run(
      sql`INSERT INTO ${table('automation_approval_requests')} (id, run_id, step_index, status, message, created_at)
          VALUES ('request', 'asking', 0, 'pending', 'Send?', ${daysAgo(0)})`
    )
    await seed('other', { root: 'other', from: LUCAS, status: 'waiting-delay' })

    const found = await receivedRunsOf(database, 'camille')
    expect(found.started).toEqual(['first'])
    // A message that came since, whose run the erasure still reaches.
    await message('m3', CAMILLE, 'since')
    await seed('since', { root: 'since', from: CAMILLE, messageId: 'm3' })
    const started = await database.client.transaction((tx) =>
      leaveReceivedRuns({ tx, dialect }, 'camille', found)
    )
    expect([...started].toSorted()).toEqual(['asking', 'first', 'since', 'waiting'])

    // Stopped here, nothing goes on: neither the delay nor the approval, whose request is gone.
    const now = new Date()
    const due = await listDueDelayedRuns(database.client, { now, limit: 9, exceptAutomations: [] })
    expect(due.map(({ id }) => id)).toEqual(['unrelated'])
    const claim = (id: string) => claimDelayedRun(database.client, { id, now, owner: 'server' })
    expect(await claim('waiting')).toBeUndefined()
    expect(await claim('unrelated')).toBeDefined()
    expect(await run(sql`SELECT id FROM ${table('automation_approval_requests')}`)).toEqual([])

    // The next sweep reads the lines as expired messages, which name nobody.
    const lines = await run(
      sql`SELECT run_id, message_id, from_address, subject FROM ${table('inbound_emails')}
          WHERE from_address <> ${CAMILLE} ORDER BY run_id`
    )
    expect(lines.map((line) => [line['run_id'], line['from_address'], line['subject']])).toEqual([
      ['asking', '', ''],
      ['first', '', ''],
      ['since', '', ''],
      ['waiting', '', ''],
    ])
    const received = await runsReceivedAs(
      database,
      lines.map((line) => ({
        automationName: '',
        messageId: String(line['message_id']),
        runId: String(line['run_id']),
      }))
    )
    expect(received.toSorted()).toEqual(['asking', 'first', 'since', 'waiting'])

    // Not stopped, the erasure deletes the runs and then the lines.
    await deleteReceivedRuns(database, started)
    expect(await left()).toEqual(['other', 'unrelated'])
    expect(
      await run(sql`SELECT id FROM ${table('inbound_emails')} WHERE from_address = ''`)
    ).toEqual([])
  })
}
