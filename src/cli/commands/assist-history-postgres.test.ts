/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { copyTakenValues, putValuesBack } from '@/infrastructure/database/dropped-data-copy'
import {
  readNotificationKey,
  readWriteNotice,
  WRITES_CHANNEL,
} from '@/infrastructure/server/cache/write-notice'
import { applyDatabaseMigrations } from './app-prelude'
import { openCheckpointStore } from './assist-checkpoints'
import { createHistory, type History } from './assist-history'
import { digestOfText } from './config-history-made'
import { writeContextOf } from './mcp-apps-write-context'
import { buildConfigWriteOperations } from './mcp-config-write'
import type { TakenByWrite } from './app-prelude-dropped-data'
import type { ServedApp } from './mcp-apps-list'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * An app on PostgreSQL, where going back does as it does on SQLite: values a
 * removal took come back, those it takes itself go after the yes, and a kind of
 * thing that holds records is never deleted.
 */

const dockerReachable = postgresContainerGate(
  'assist-history-postgres',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const ROOM = '      - { id: 2, name: room, label: Room, type: single-line-text }\n'

const WITH_ROOM = `name: studio
version: 1.0.0
tables:
  - id: 1
    name: bookings
    allowDestructive: true
    fields:
      - { id: 1, name: client, label: Client, type: single-line-text }
${ROOM}`

const WITHOUT_ROOM = WITH_ROOM.replace(ROOM, '')

/** The same app, whose bookings do not let their values go. */
const PLAIN = WITH_ROOM.replace('    allowDestructive: true\n', '')
const PHONE = '      - { id: 3, name: phone, label: Phone, type: single-line-text }\n'

const SUPPLIERS = `  - id: 2
    name: suppliers
    label: Supplier
    labelPlural: Suppliers
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text }
`

describe.skipIf(!dockerReachable)('going back on PostgreSQL', () => {
  const state: { dir: string; kept: string; container?: StartedPostgreSqlContainer; sql?: SQL } = {
    dir: '',
    kept: '',
  }

  const sql = (): SQL => {
    if (state.sql === undefined) throw new Error('the database is open')
    return state.sql
  }

  const served = (): ServedApp => ({
    listed: { id: 'studio', name: 'studio', folder: 'studio', reachable: true },
    folder: state.dir,
    configPath: join(state.dir, 'app.yaml'),
    appName: 'studio',
  })

  /** A window of the app, whose History keeps its lines beside the conversation. */
  const windowOpens = async (): Promise<History> => {
    const history = createHistory(served(), 'en')
    await history.open(await openCheckpointStore(state.kept, Date.now()), [])
    return history
  }

  /** Write `text` over `now` as a request does, listed in History with what it took, the app not started since. */
  const changedOnFile = async (history: History, id: string, now: string, text: string) => {
    const before = await history.point()
    const kept: { taken: TakenByWrite | undefined } = { taken: undefined }
    const written = await buildConfigWriteOperations({
      ...writeContextOf(served(), join(state.dir, 'app.yaml')),
      keepTaken: async (taken) => {
        kept.taken = taken
      },
    }).writeFile({
      path: 'app.yaml',
      content: text,
      expectedSha: digestOfText(now),
      acknowledgeDataLoss: true,
    })
    expect(written.kind).toBe('result')
    await history.change(id, 'A change.', before, kept.taken)
  }

  /** The same, the app started on it. */
  const changed = async (history: History, id: string, now: string, text: string) => {
    await changedOnFile(history, id, now, text)
    await appTakes(text)
  }

  /** Bring the database to `text`, as the running app does once it takes the file. */
  const appTakes = async (text: string): Promise<void> => {
    const decoded = decodeAppConfigObject(Bun.YAML.parse(text), {})
    if (!decoded.valid) throw new Error('the studio decodes')
    await applyDatabaseMigrations(
      decoded.app,
      { authoredTableIds: decoded.authoredTableIds },
      { DATABASE_URL: state.container?.getConnectionUri() }
    )
  }

  beforeAll(async () => {
    state.dir = await mkdtemp(join(tmpdir(), 'sovrium-history-pg-'))
    state.kept = await mkdtemp(join(tmpdir(), 'sovrium-history-pg-kept-'))
    state.container = await startPostgresTestContainer()
    const url = state.container.getConnectionUri()
    state.sql = new SQL(url, { max: 1 })
    await writeFile(join(state.dir, '.env'), `DATABASE_URL=${url}\n`)
    await writeFile(join(state.dir, 'app.yaml'), WITH_ROOM)
    await appTakes(WITH_ROOM)
    await state.sql`INSERT INTO bookings (client, room) VALUES ('Ada', 'Studio A'), ('Ben', NULL)`
  }, 120_000)

  afterAll(async () => {
    await state.sql?.close()
    await state.container?.stop()
    await rm(state.dir, { recursive: true, force: true })
    await rm(state.kept, { recursive: true, force: true })
  })

  test('brings back a removed detail with the values its records held', async () => {
    const history = await windowOpens()
    const change = crypto.randomUUID()
    await changed(history, change, WITH_ROOM, WITHOUT_ROOM)
    // The values are gone from the database itself, not only from the app.
    expect(
      await sql()`SELECT 1 FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'room'`
    ).toHaveLength(0)
    await sql()`INSERT INTO bookings (client) VALUES ('Cid')`

    const asked = await history.restore(change)
    if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
    expect(asked.missing).toEqual([])
    expect((await history.restore(change, asked.planHash)).kind).toBe('restored')

    expect(await readFile(join(state.dir, 'app.yaml'), 'utf-8')).toBe(WITH_ROOM)
    const rows = await sql()`SELECT client, room FROM bookings ORDER BY id`
    expect(rows.map((row: Readonly<Record<string, unknown>>) => ({ ...row }))).toEqual([
      { client: 'Ada', room: 'Studio A' },
      { client: 'Ben', room: null },
      { client: 'Cid', room: null },
    ])
  }, 60_000)

  test('deletes the values of a detail after the yes, and brings them back', async () => {
    await writeFile(join(state.dir, 'app.yaml'), PLAIN)
    const history = await windowOpens()
    const before = await history.point()
    const withPhone = PLAIN.replace(ROOM, `${ROOM}${PHONE}`)
    await writeFile(join(state.dir, 'app.yaml'), withPhone)
    await history.change('phone', 'Bookings have a phone.', before)
    await appTakes(withPhone)
    await sql()`UPDATE bookings SET phone = '01' WHERE client = 'Ada'`

    const asked = await history.restore('phone')
    if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
    expect(asked).toMatchObject({
      card: 'data-loss',
      losses: [{ what: 'phone of bookings', count: 1 }],
    })
    expect((await history.restore('phone', asked.planHash)).kind).toBe('restored')
    const back = await readFile(join(state.dir, 'app.yaml'), 'utf-8')
    expect(back).toContain('allowDestructive: true')
    await appTakes(back)
    expect(
      await sql()`SELECT 1 FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'phone'`
    ).toHaveLength(0)

    const again = history.entries()[0]?.id ?? ''
    const card = await history.restore(again)
    if (card.kind !== 'needs-consent') throw new Error(`not asked: ${card.kind}`)
    expect((await history.restore(again, card.planHash)).kind).toBe('restored')
    expect(await readFile(join(state.dir, 'app.yaml'), 'utf-8')).toBe(withPhone)
    const rows = await sql()`SELECT phone FROM bookings WHERE client = 'Ada'`
    expect(rows[0]?.phone).toBe('01')
  }, 60_000)

  test('gives each kind of value back from beside its line, once, blank text not counted', async () => {
    const details = `      - { id: 4, name: stage, type: single-select, options: [New, Won], default: New }
      - { id: 5, name: tags, type: multi-select, options: [Red, Blue] }
      - { id: 6, name: price, type: decimal }
      - { id: 7, name: seen_at, type: datetime }
      - { id: 8, name: plans, type: multiple-attachments }
      - { id: 9, name: note, type: long-text }
`
    const plain = await readFile(join(state.dir, 'app.yaml'), 'utf-8')
    const base = plain.includes('allowDestructive')
      ? plain
      : plain.replace('    fields:', '    allowDestructive: true\n    fields:')
    const full = base.replace(ROOM, `${ROOM}${details}`)
    await writeFile(join(state.dir, 'app.yaml'), full)
    await appTakes(full)
    await sql()`UPDATE bookings SET stage = 'Won', tags = ARRAY['Red', 'Blue'], price = 12.345678, seen_at = '2026-01-02T03:04:05Z', plans = '[{"key":"plans/1.png"}]', note = 'Rings twice' WHERE client = 'Ada'`
    await sql()`UPDATE bookings SET note = ${' \n'} WHERE client = 'Ben'`
    const held = async () =>
      (
        await sql()`SELECT stage, tags, price, seen_at, plans, note FROM bookings WHERE client = 'Ada'`
      ).map((row: Readonly<Record<string, unknown>>) => ({ ...row }))
    const before = await held()

    const change = crypto.randomUUID()
    await changed(await windowOpens(), change, full, base)
    const store = await openCheckpointStore(state.kept, Date.now())
    const line = (await store.load()).find(({ id }) => id === change)
    expect(line?.took?.map(({ column, count }) => [column, count])).toContainEqual(['note', 1])

    const later = await windowOpens()
    const asked = await later.restore(change)
    if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
    expect(asked.missing).toEqual([])
    expect((await later.restore(change, asked.planHash)).kind).toBe('restored')
    expect(await held()).toEqual(before)
    expect(await store.values(change)).toEqual([])
    await sql()`UPDATE bookings SET note = NULL`
  }, 60_000)

  test('brings a price back to the nearest its earlier kind holds, and counts it first', async () => {
    const PRICE = '      - { id: 14, name: price, type: integer }\n'
    const before = await readFile(join(state.dir, 'app.yaml'), 'utf-8')
    const whole = `${WITH_ROOM}${PRICE}`
    const cents = whole.replace('name: price, type: integer', 'name: price, type: decimal')
    await writeFile(join(state.dir, 'app.yaml'), whole)
    await appTakes(whole)
    await sql()`DELETE FROM bookings`
    await sql()`INSERT INTO bookings (client, price) VALUES ('A', 7), ('B', 4)`
    const history = await windowOpens()
    const change = crypto.randomUUID()
    await changed(history, change, whole, cents)
    await sql()`UPDATE bookings SET price = 2.5 WHERE client = 'A'`
    await changed(history, crypto.randomUUID(), cents, WITH_ROOM)

    const asked = await history.restore(change)
    if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
    expect(asked).toMatchObject({
      ...{ card: 'restore', losses: [], later: 1 },
      missing: [{ what: 'price of bookings (in part)', count: 1 }],
    })
    expect((await history.restore(change, asked.planHash)).kind).toBe('restored')
    expect(await readFile(join(state.dir, 'app.yaml'), 'utf-8')).toBe(whole)
    const rows = await sql()`SELECT price FROM bookings ORDER BY client`
    expect(rows.map(({ price }: Readonly<Record<string, unknown>>) => price)).toEqual([3, 4])
    await sql()`DELETE FROM bookings`
    await writeFile(join(state.dir, 'app.yaml'), before)
    await appTakes(before)
  }, 60_000)

  test('keeps what was typed since a change the database has not taken', async () => {
    const STAGE =
      '      - { id: 12, name: stage, type: single-select, options: [New, Won, Lost] }\n'
    const SEEN = '      - { id: 13, name: seen, type: datetime }\n'
    const before = await readFile(join(state.dir, 'app.yaml'), 'utf-8')
    const full = `${WITH_ROOM}${STAGE}${SEEN}`
    const held = async () =>
      (await sql()`SELECT client, room, stage, seen::text FROM bookings ORDER BY client`).map(
        (row: Readonly<Record<string, unknown>>) => ({ ...row })
      )
    for (const text of [
      `${WITHOUT_ROOM}${STAGE}`,
      full.replace('name: room, label: Room', 'name: place, label: Place'),
      full.replace('[New, Won, Lost]', '[New]'),
    ]) {
      await writeFile(join(state.dir, 'app.yaml'), full)
      await appTakes(full)
      await sql()`DELETE FROM bookings`
      await sql()`INSERT INTO bookings (client, room, stage, seen) VALUES ('A', 'One', 'Won', '2026-01-02T03:04:05.123456Z'), ('B', 'Two', 'Won', NULL), ('C', 'Three', 'Won', NULL)`
      const change = crypto.randomUUID()
      await changedOnFile(await windowOpens(), change, full, text)
      // Written again, emptied, and changed in a record that goes in the trash.
      await sql()`UPDATE bookings SET room = 'Loft', stage = 'New' WHERE client = 'A'`
      await sql()`UPDATE bookings SET room = NULL, stage = NULL WHERE client = 'B'`
      await sql()`UPDATE bookings SET room = 'Attic', deleted_at = now() WHERE client = 'C'`
      const typed = await held()

      const history = await windowOpens()
      const asked = await history.restore(change)
      if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
      expect(asked).toMatchObject({ card: 'restore', losses: [], missing: [] })
      const answer = await history.restore(change, asked.planHash)
      expect(answer.kind === 'restored' && answer.line.text).toBe('Went back to before: A change.')
      expect(await readFile(join(state.dir, 'app.yaml'), 'utf-8')).toBe(full)
      expect(await held()).toEqual(typed)
    }
    await sql()`DELETE FROM bookings`
    await writeFile(join(state.dir, 'app.yaml'), before)
    await appTakes(before)
  }, 60_000)

  test('keeps what was typed since when two changes are gone back on one after the other', async () => {
    const before = await readFile(join(state.dir, 'app.yaml'), 'utf-8')
    await writeFile(join(state.dir, 'app.yaml'), WITH_ROOM)
    await appTakes(WITH_ROOM)
    await sql()`DELETE FROM bookings`
    await sql()`INSERT INTO bookings (client, room) VALUES ('A', 'One'), ('B', 'Two'), ('C', 'Three')`
    const history = await windowOpens()
    const [removal, addition] = [crypto.randomUUID(), crypto.randomUUID()]
    await changedOnFile(history, removal, WITH_ROOM, WITHOUT_ROOM)
    await changedOnFile(history, addition, WITHOUT_ROOM, `${WITHOUT_ROOM}${PHONE}`)
    await sql()`UPDATE bookings SET room = 'Loft' WHERE client = 'A'`
    await sql()`UPDATE bookings SET room = NULL WHERE client = 'B'`
    for (const [id, text] of [
      [addition, WITHOUT_ROOM],
      [removal, WITH_ROOM],
    ] as const) {
      const asked = await history.restore(id)
      if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
      expect(asked).toMatchObject({ card: 'restore', losses: [], missing: [] })
      expect((await history.restore(id, asked.planHash)).kind).toBe('restored')
      expect(await readFile(join(state.dir, 'app.yaml'), 'utf-8')).toBe(text)
    }
    const rows = await sql()`SELECT room FROM bookings ORDER BY client`
    expect(rows.map(({ room }: Readonly<Record<string, unknown>>) => room)).toEqual([
      'Loft',
      null,
      'Three',
    ])
    await sql()`DELETE FROM bookings`
    await writeFile(join(state.dir, 'app.yaml'), before)
    await appTakes(before)
  }, 60_000)

  /** What the running app hears of `work`: the tables each notice names. */
  const heardDuring = async (work: () => Promise<void>): Promise<readonly unknown[]> => {
    const listener = new SQL(state.container?.getConnectionUri() ?? '', { max: 1 })
    const key = await Effect.runPromise(readNotificationKey(sql()))
    const heard: unknown[] = []
    try {
      const last = Promise.withResolvers<void>()
      await listener.listen(WRITES_CHANNEL, (raw: string) => {
        if (raw === 'over') last.resolve()
        else heard.push(readWriteNotice(key, raw))
      })
      await work()
      // Notices arrive in the order they were sent: once this one is there, all are.
      await sql().notify(WRITES_CHANNEL, 'over')
      await last.promise
      return heard
    } finally {
      await listener.close()
    }
  }

  test('finishes a going back cut short before its values, and tells the running app the table written', async () => {
    const STAGE =
      '      - { id: 10, name: stage, type: single-select, options: [New, Won, Lost], default: New }\n'
    const SEEN = '      - { id: 11, name: seen, type: datetime, default: now }\n'
    const without = WITH_ROOM.replace(ROOM, '')
    const full = `${without}${ROOM}${STAGE}${SEEN}`
    await writeFile(join(state.dir, 'app.yaml'), full)
    await appTakes(full)
    await sql()`DELETE FROM bookings`
    await sql()`INSERT INTO bookings (client, room, stage, seen) VALUES ('Ada', 'Studio A', 'Won', '2026-01-02T03:04:05Z'), ('Ben', 'Studio B', 'Won', '2026-01-03T03:04:05Z')`
    const held = async () =>
      (await sql()`SELECT client, room, stage, seen FROM bookings ORDER BY client`).map(
        (row: Readonly<Record<string, unknown>>) => ({ ...row })
      )
    const [ada] = await held()
    const change = crypto.randomUUID()
    await changed(await windowOpens(), change, full, without)

    // The files came back and the app took them, then nothing more: each detail
    // is empty, or filled with what it starts with. Ben's were filled in since.
    await writeFile(join(state.dir, 'app.yaml'), full)
    await appTakes(full)
    await sql()`UPDATE bookings SET room = 'Loft', stage = 'Lost', seen = '2026-02-02T00:00:00Z' WHERE client = 'Ben'`
    const [filled, ben] = await held()
    expect(filled).toMatchObject({ room: null, stage: 'New' })

    const goesBack = async (): Promise<void> => {
      const history = await windowOpens()
      const asked = await history.restore(change)
      if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
      const answer = await history.restore(change, asked.planHash)
      expect(answer.kind === 'restored' && answer.line.text).toBe('Went back to before: A change.')
    }
    const heard = await heardDuring(goesBack)
    expect(await held()).toEqual([ada, ben])
    expect(new Set(heard.map((notice) => JSON.stringify(notice)))).toEqual(
      new Set([JSON.stringify({ kind: 'tables', tables: ['bookings'] })])
    )

    // Once more: nothing is left to bring, nothing changes and nothing is told.
    expect(await heardDuring(goesBack)).toEqual([])
    expect(await held()).toEqual([ada, ben])
  }, 60_000)

  test('puts back what a choice that went had taken, but where another came since', async () => {
    await sql()`CREATE TABLE visits (id SERIAL PRIMARY KEY, tags TEXT[], stage TEXT)`
    await sql()`INSERT INTO visits (tags, stage) VALUES (ARRAY['Red', 'Blue'], 'Won'), (ARRAY['Red'], 'Won'), (NULL, 'New')`
    const config = {
      dialect: 'postgres' as const,
      databaseUrl: state.container?.getConnectionUri() ?? '',
    }
    const tags = { type: 'multi-select', options: ['Red', 'Blue'] }
    const stage = { type: 'single-select', options: ['New', 'Won'], default: 'New', required: true }
    const taken = await Effect.runPromise(
      copyTakenValues(config, [
        { table: 'visits', column: 'tags', before: tags, after: { ...tags, options: ['Blue'] } },
        { table: 'visits', column: 'stage', before: stage, after: { ...stage, options: ['New'] } },
      ])
    )
    // What the change leaves in their place, but for one visit moved by hand since.
    await sql()`UPDATE visits SET tags = CASE id WHEN 1 THEN ARRAY['Blue'] END, stage = CASE id WHEN 2 THEN 'Lost' ELSE 'New' END`
    for (const { copy } of taken)
      expect(await Effect.runPromise(putValuesBack(config, { ...copy, wasGone: false }))).toBe(true)
    const visits = await sql()`SELECT tags, stage FROM visits ORDER BY id`
    expect(visits.map((row: Readonly<Record<string, unknown>>) => ({ ...row }))).toEqual([
      { tags: ['Red', 'Blue'], stage: 'Won' },
      { tags: ['Red'], stage: 'Lost' },
      { tags: null, stage: 'New' },
    ])
    await sql()`DROP TABLE visits`
  }, 60_000)

  test('is refused at once over a kind of thing that holds records', async () => {
    const now = await readFile(join(state.dir, 'app.yaml'), 'utf-8')
    const history = await windowOpens()
    const before = await history.point()
    const withSuppliers = `${now}${SUPPLIERS}`
    await writeFile(join(state.dir, 'app.yaml'), withSuppliers)
    await history.change('suppliers', 'Added suppliers.', before)
    await appTakes(withSuppliers)
    await sql()`INSERT INTO suppliers (name) VALUES ('Rungis'), ('Metro'), ('Biocoop')`
    await sql()`UPDATE suppliers SET deleted_at = now() WHERE name = 'Metro'`

    const answer = await history.restore('suppliers')
    expect(answer.kind === 'refused' && answer.text).toBe(
      'Going back would delete 3 suppliers (1 in the trash), and the app keeps them. Nothing was written. Delete them for good in the app first, then go back.'
    )
    expect(await readFile(join(state.dir, 'app.yaml'), 'utf-8')).toBe(withSuppliers)
  }, 60_000)
})
