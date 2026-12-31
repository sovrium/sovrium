/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { WriteGenerations } from '@/application/ports/services/write-context'
import {
  RESYNC_EVERY_READER,
  RESYNC_ROWS_KEY,
} from '@/domain/models/app/tables/realtime-row-scope-service'
import { addChannelListener } from '@/infrastructure/realtime/channel-manager'
import { installRealtimeHub } from '@/infrastructure/realtime/current-realtime-hub'
import { makeRealtimeHubState } from '@/infrastructure/realtime/realtime-hub-live'
import { tableChannel } from '@/infrastructure/realtime/record-change-publisher'
import { WriteGenerationsLive } from '@/infrastructure/server/cache/write-generations'
import { purgeAccount } from './account-purge'
import { resolvePurgeTableAuthorship } from './account-purge-authorship'
import { getDb, resetDbCache } from './drizzle/db-bun'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'

/**
 * Each writer of an erasure changes an app table; once the erasure commits,
 * every table moves its write generation and receives ONE `resync` notice
 * naming the table and nothing else. No change is announced: an event would
 * carry the erased row's id, tied to the person erased (standing rule S5).
 */

/** The app's tables, one per writer of the erasure, and one it never writes. */
const TABLES = [
  {
    name: 'tasks',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'owner', type: 'created-by' },
      { name: 'editor', type: 'updated-by' },
    ],
  },
  { name: 'squads', fields: [{ name: 'members', type: 'user', allowMultiple: true }] },
  { name: 'slots', fields: [{ name: 'label', type: 'single-line-text' }] },
  { name: 'contracts', fields: [{ name: 'signed', type: 'signature' }] },
  { name: 'notes', fields: [{ name: 'body', type: 'single-line-text' }] },
] as const

/** The form whose appointments book into `slots`. */
const FORMS = [{ name: 'book', submitTo: { table: 'slots' }, fields: [{ kind: 'appointment' }] }]

const APP_TABLES = TABLES.map((table) =>
  resolvePurgeTableAuthorship(
    TABLES as unknown as Parameters<typeof resolvePurgeTableAuthorship>[0],
    table.name
  )
)

type Event = Readonly<Record<string, unknown>>

/** A table no test writes: its generation is the one every unwritten table holds. */
const UNWRITTEN = 'never_written_by_any_test'

/** The generation of `table` in `appId`. */
const generationOf = (appId: string, table: string): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const generations = yield* WriteGenerations
      return yield* generations.current(appId, table)
    }).pipe(Effect.provide(WriteGenerationsLive))
  )

/** Erase `userId` in `appId`, collecting every event any table's stream receives. */
const eraseListening = async (appId: string, userId: string): Promise<readonly Event[]> => {
  const events: Event[] = []
  const unsubscribe = TABLES.map((table) =>
    addChannelListener(tableChannel(appId, table.name), (event) => {
      events.push(event)
    })
  )
  try {
    const outcome = await purgeAccount(
      userId,
      APP_TABLES,
      { name: appId, forms: FORMS, runs: undefined },
      {
        database: { client: getDb(), dialect: dialectOf('sqlite') },
        inTransaction: (body) => getDb().transaction(body),
        removeObjects: () => Promise.resolve(),
      }
    )
    expect(outcome).toEqual({ _tag: 'Erased' })
    return events
  } finally {
    unsubscribe.forEach((stop) => stop())
  }
}

/** The keys a notice may carry: nothing that names a person, a row or a write. */
const NOTICE_KEYS = ['reason', 'rows', 'table', 'timestamp', 'type']

/**
 * Every table the erasure was handed moved once and was told once to read
 * again, by a notice that names nobody: its table, a fixed reason, the time,
 * and the marker that sends it to every reader unjudged. No change, no row, no
 * id, no field, no mutation id; and none of `traces` anywhere in what was sent.
 */
const expectAnnouncedNamingNobody = (
  appId: string,
  events: readonly Event[],
  traces: readonly string[]
): void => {
  // One bump, from the process's one clock: every table holds the same new
  // value, above what a table nothing wrote holds (the database's epoch).
  const moved = TABLES.map((table) => generationOf(appId, table.name))
  expect(new Set(moved).size).toBe(1)
  expect(moved[0] ?? 0).toBeGreaterThan(generationOf(appId, UNWRITTEN))
  expect(events.map((event) => event['table']).toSorted()).toEqual(
    TABLES.map((table) => table.name).toSorted()
  )
  events.forEach((event) => {
    expect(Object.keys(event).toSorted()).toEqual(NOTICE_KEYS)
    expect(Object.getOwnPropertySymbols(event)).toEqual([])
    expect(event).toMatchObject({
      type: 'resync',
      reason: 'bulk-change',
      [RESYNC_ROWS_KEY]: RESYNC_EVERY_READER,
    })
    expect(String(event['timestamp'])).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    const { timestamp: _timestamp, ...told } = event
    const sent = JSON.stringify(told)
    traces.forEach((trace) => expect(sent).not.toContain(trace))
  })
}

describe('an erasure moves the generation of the tables it wrote and tells each once, naming nobody', () => {
  let priorDatabaseUrl: string | undefined
  let tempDir: string
  let dbPath: string
  const hub: { uninstall: () => void } = { uninstall: () => undefined }

  beforeAll(async () => {
    priorDatabaseUrl = process.env['DATABASE_URL']
    tempDir = mkdtempSync(join(tmpdir(), 'sovrium-erasure-generations-'))
    dbPath = join(tempDir, 'erasure.db')
    process.env['DATABASE_URL'] = `file:${dbPath}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
    write('CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT, owner TEXT, editor TEXT)')
    write('CREATE TABLE squads (id INTEGER PRIMARY KEY, members TEXT)')
    write('CREATE TABLE slots (id INTEGER PRIMARY KEY, label TEXT)')
    write('CREATE TABLE contracts (id INTEGER PRIMARY KEY, signed TEXT)')
    write('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)')
  })

  afterAll(() => {
    const client = (getDb() as unknown as { readonly $client?: { readonly close?: () => unknown } })
      .$client
    client?.close?.()
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    resetDbCache()
    rmSync(tempDir, { recursive: true, force: true })
  })

  beforeEach(() => {
    hub.uninstall = installRealtimeHub(makeRealtimeHubState())
  })

  afterEach(() => {
    hub.uninstall()
  })

  /** Write straight to the file, outside the client under test. */
  function write(statement: string, ...values: readonly (string | number)[]): void {
    const raw = new Database(dbPath)
    try {
      raw.query(statement).run(...values)
    } finally {
      raw.close()
    }
  }

  /** Read straight from the file. */
  const read = (statement: string, ...values: readonly (string | number)[]): readonly Event[] => {
    const raw = new Database(dbPath)
    try {
      return raw.query(statement).all(...values) as readonly Event[]
    } finally {
      raw.close()
    }
  }

  const member = (id: string): void => {
    const now = Date.now()
    write(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
      id,
      id,
      `${id}@example.com`,
      now,
      now
    )
  }

  test('her authored rows: deleted for good, the stamp she left on another row shed', async () => {
    member('ada')
    write("INSERT INTO tasks VALUES (101, 'Her task', 'ada', NULL)")
    write("INSERT INTO tasks VALUES (102, 'A colleague task', 'zoe', 'ada')")

    const events = await eraseListening('erasure-authorship', 'ada')

    expect(read('SELECT id, editor FROM tasks WHERE id IN (101, 102)')).toEqual([
      { id: 102, editor: null },
    ])
    expectAnnouncedNamingNobody('erasure-authorship', events, ['ada', 'Her task', '101', '102'])
  })

  test('the bookings she made: deleted for good with her submission', async () => {
    member('bea')
    write("INSERT INTO slots VALUES (201, 'Her slot')")
    write(
      `INSERT INTO system_form_submissions (id, form_name, submitter_user_id, linked_record_table, linked_record_id, submitted_at)
       VALUES ('sub-bea', 'book', 'bea', 'slots', '201', ?)`,
      Date.now()
    )

    const events = await eraseListening('erasure-bookings', 'bea')

    expect(read('SELECT id FROM slots WHERE id = 201')).toEqual([])
    expectAnnouncedNamingNobody('erasure-bookings', events, ['bea', 'Her slot', '201', 'sub-bea'])
  })

  test('the lists of people naming her: she leaves, the others stay in order', async () => {
    member('cleo')
    write(`INSERT INTO squads VALUES (301, '["zoe","cleo","yann"]')`)

    const events = await eraseListening('erasure-user-lists', 'cleo')

    expect(read('SELECT members FROM squads WHERE id = 301')).toEqual([
      { members: '["zoe","yann"]' },
    ])
    expectAnnouncedNamingNobody('erasure-user-lists', events, ['cleo', 'zoe', 'yann', '301'])
  })

  test('the signatures she gave: her name and account leave, the statement stays', async () => {
    member('dora')
    const signature = {
      version: 2,
      evidenceId: 'e-401',
      image: '',
      signerName: 'Dora',
      signedAt: '2026-11-02T09:00:00.000Z',
      statement: 'I approve.',
      method: 'typed',
      identity: { kind: 'account', userId: 'dora' },
    }
    write('INSERT INTO contracts VALUES (401, ?)', JSON.stringify(signature))

    const events = await eraseListening('erasure-signatures', 'dora')

    const [row] = read('SELECT signed FROM contracts WHERE id = 401')
    const stored = JSON.parse(String(row?.['signed'])) as Event
    expect(stored['signerName']).toBe('[erased]')
    expect(stored['statement']).toBe('I approve.')
    expect(stored['identity']).toEqual({ kind: 'account' })
    expectAnnouncedNamingNobody('erasure-signatures', events, ['dora', 'Dora', 'e-401', '401'])
  })

  test('a refused erasure writes nothing, moves no generation and tells no one', async () => {
    write(
      `INSERT INTO auth_user (id, name, email, email_verified, role, created_at, updated_at)
       VALUES ('eve', 'Eve', 'eve@example.com', 0, 'admin', ?, ?)`,
      Date.now(),
      Date.now()
    )
    const told: Event[] = []
    const stop = addChannelListener(tableChannel('erasure-refused', 'tasks'), (event) => {
      told.push(event)
    })
    const outcome = await purgeAccount(
      'eve',
      APP_TABLES,
      { name: 'erasure-refused', runs: undefined },
      {
        database: { client: getDb(), dialect: dialectOf('sqlite') },
        inTransaction: (body) => getDb().transaction(body),
        removeObjects: () => Promise.resolve(),
      }
    )
    stop()
    expect(outcome._tag).toBe('Refused')
    expect(generationOf('erasure-refused', 'tasks')).toBe(
      generationOf('erasure-refused', UNWRITTEN)
    )
    expect(told).toEqual([])
  })
})
