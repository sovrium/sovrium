/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { watch } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { applyDatabaseMigrations } from './app-prelude'
import { readHeldTables, type TakenByWrite } from './app-prelude-dropped-data'
import { openCheckpointStore } from './assist-checkpoints'
import { createHistory, type History } from './assist-history'
import { digestOfText } from './config-history-made'
import { writeContextOf } from './mcp-apps-write-context'
import { buildConfigWriteOperations } from './mcp-config-write'
import type { ServedApp } from './mcp-apps-list'
import type { ServerStatusDocument } from '@/infrastructure/server/status-file'

/**
 * A going back that put the app back and not the values: cut short between the
 * two, or made while the app ran and did not take the files. Going back on the
 * same change once more brings them, and the line of each says what is not back.
 */

const state: { dir: string; kept: string; saved: Readonly<Record<string, string | undefined>> } = {
  dir: '',
  kept: '',
  saved: {},
}

const ENV_KEYS = ['SOVRIUM_LOCK_DIR', 'SOVRIUM_DATA_DIR', 'DATABASE_URL'] as const

const CHANGE = Bun.randomUUIDv5('the removal', 'url')

const DETAILS = `      - { id: 2, name: room, label: Room, type: single-line-text }
      - { id: 3, name: stage, label: Stage, type: single-select, options: [New, Won, Lost], default: New }
`

const WITH = `name: studio
version: 1.0.0
tables:
  - id: 1
    name: bookings
    allowDestructive: true
    fields:
      - { id: 1, name: client, label: Client, type: single-line-text }
${DETAILS}`

const WITHOUT = WITH.replace(DETAILS, '')

const FLOOR = `      - { id: 4, name: floor, label: Floor, type: single-line-text }\n`

const appFile = (): string => join(state.dir, 'app.yaml')

const served = (): ServedApp => ({
  listed: { id: 'studio', name: 'studio', folder: 'studio', reachable: true },
  folder: state.dir,
  configPath: appFile(),
  appName: 'studio',
})

const inDatabase = (statement: string): readonly unknown[] => {
  const db = new Database(join(state.dir, 'records.db'))
  const rows = db.query(statement).values()
  db.close()
  return rows
}

const bookings = (): readonly unknown[] =>
  inDatabase('SELECT client, room, stage FROM bookings ORDER BY id')

/** Bring the database to the app as its file holds it, as its next start does. */
const appStarts = async (): Promise<void> => {
  const decoded = decodeAppConfigObject(Bun.YAML.parse(await readFile(appFile(), 'utf-8')), {})
  if (!decoded.valid) throw new Error('the app does not decode')
  await applyDatabaseMigrations(
    decoded.app,
    { authoredTableIds: decoded.authoredTableIds },
    { DATABASE_URL: `file:${join(state.dir, 'records.db')}` }
  )
}

const windowOpens = async (): Promise<History> => {
  const history = createHistory(served(), 'en')
  await history.open(await openCheckpointStore(state.kept, Date.now()), [])
  return history
}

/** The app written as `content` by a request, listed as `text` with what it took. */
const changed = async (id: string, text: string, content: string): Promise<void> => {
  const history = await windowOpens()
  const before = await history.point()
  const kept: { taken: TakenByWrite | undefined } = { taken: undefined }
  const written = await buildConfigWriteOperations({
    ...writeContextOf(served(), appFile()),
    keepTaken: async (taken) => {
      kept.taken = taken
    },
  }).writeFile({
    path: 'app.yaml',
    content,
    expectedSha: digestOfText(await readFile(appFile(), 'utf-8')),
    acknowledgeDataLoss: true,
  })
  expect(written.kind).toBe('result')
  await history.change(id, text, before, kept.taken)
}

/** Go back to before a change, the removal unless said, saying yes: what it answers. */
const goneBack = async (history: History, id = CHANGE) => {
  const asked = await history.restore(id)
  if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
  return { asked, answer: await history.restore(id, asked.planHash) }
}

/** The names of what is kept beside the conversation. */
const keptFiles = async (): Promise<readonly string[]> =>
  (await readdir(join(state.kept, 'checkpoints'))).toSorted()

const lineOf = (answer: Awaited<ReturnType<History['restore']>>): string =>
  answer.kind === 'restored' ? answer.line.text : `none: ${answer.kind}`

const status = (over: Partial<ServerStatusDocument>): Promise<number> =>
  Bun.write(
    join(state.dir, 'lock', 'status.json'),
    JSON.stringify({
      seq: 1,
      state: 'serving',
      pid: process.pid,
      port: 1,
      configHash: '',
      configPath: appFile(),
      updatedAt: new Date().toISOString(),
      ...over,
    })
  )

/** The app runs, as its lock and status files say: this very process stands for it. */
const appRuns = async (over: Partial<ServerStatusDocument>): Promise<void> => {
  await mkdir(join(state.dir, 'lock'), { recursive: true })
  await writeFile(
    join(state.dir, 'lock', 'lock'),
    JSON.stringify({ pid: process.pid, port: 1, configHash: '', configPath: appFile() })
  )
  await status(over)
}

const NOT_YET =
  'Went back to before: Removed the room and the stage. Not back yet: 2 room of bookings, 3 stage of bookings. Go back to before that change once more to bring them.'
const DONE = 'Went back to before: Removed the room and the stage.'

const REFUSED = {
  kind: 'refused' as const,
  text: 'Going back was refused. Nothing was written. Say here what you want changed instead.',
}

const ALL_BACK = [
  ['Ada', 'Studio A', 'Won'],
  ['Ben', 'Studio B', 'Won'],
  ['Cid', null, 'New'],
]

beforeAll(() => {
  state.saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
})

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = state.saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-not-back-unit-'))
  state.kept = await mkdtemp(join(tmpdir(), 'sovrium-not-back-kept-'))
  process.env['SOVRIUM_LOCK_DIR'] = join(state.dir, 'lock')
  process.env['SOVRIUM_DATA_DIR'] = join(state.dir, 'data')
  delete process.env['DATABASE_URL']
  await writeFile(
    join(state.dir, '.env'),
    `DATABASE_URL=file:${join(state.dir, 'records.db')}\nSOVRIUM_LOCK_DIR=${join(state.dir, 'lock')}\n`
  )
  await writeFile(appFile(), WITH)
  await appStarts()
  inDatabase(
    "INSERT INTO bookings (client, room, stage) VALUES ('Ada', 'Studio A', 'Won'), ('Ben', 'Studio B', 'Won'), ('Cid', NULL, 'New')"
  )
  await changed(CHANGE, 'Removed the room and the stage.', WITHOUT)
  await appStarts()
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
  await rm(state.kept, { recursive: true, force: true })
})

describe('a going back cut short once the files were back', () => {
  test('is finished by the next one, the database brought to the app first', async () => {
    await writeFile(appFile(), WITH)
    const history = await windowOpens()
    const { asked, answer } = await goneBack(history)
    // No file is written: no later change goes.
    expect(asked).toMatchObject({ card: 'restore', losses: [], missing: [], later: 0 })
    expect(lineOf(answer)).toBe(DONE)
    expect(bookings()).toEqual(ALL_BACK)
  })

  test('is finished where the details came back empty, or filled with what they start with', async () => {
    await writeFile(appFile(), WITH)
    await appStarts()
    expect(bookings()[0]).toEqual(['Ada', null, 'New'])
    // One record was filled in by hand since: what she wrote stays.
    inDatabase("UPDATE bookings SET room = 'Loft', stage = 'Lost' WHERE client = 'Ben'")
    const history = await windowOpens()
    expect(lineOf((await goneBack(history)).answer)).toBe(DONE)
    const back = [ALL_BACK[0], ['Ben', 'Loft', 'Lost'], ALL_BACK[2]]
    expect(bookings()).toEqual(back)

    // Asked once more, nothing is left to bring, and nothing changes.
    expect(lineOf((await goneBack(history)).answer)).toBe(DONE)
    expect(bookings()).toEqual(back)
  })
})

/** Whether a going back can be sure of what the database holds. */
const isSure = async (): Promise<boolean> => {
  const held = await readHeldTables(writeContextOf(served(), appFile()))
  return held.kind === 'read' && held.mark !== undefined
}

describe('a going back while the app runs', () => {
  test('is sure of what the database holds only while no app takes a save', async () => {
    expect(await isSure()).toBe(true)
    await appRuns({ reloadsOnSave: false })
    expect(await isSure()).toBe(true)
    for (const over of [{ reloadsOnSave: true }, {}]) {
      await appRuns(over)
      expect(await isSure()).toBe(false)
    }
  })

  test('says what is not back yet, as long as the app has not taken the files', async () => {
    await appRuns({ reloadsOnSave: false })
    const history = await windowOpens()
    const first = await goneBack(history)
    expect(lineOf(first.answer)).toBe(NOT_YET)
    expect(history.entries()[0]?.text).toBe(NOT_YET)
    expect(await readFile(appFile(), 'utf-8')).toBe(WITH)

    // The database does not have them yet: they stay in their copy, in a later window too.
    expect(lineOf((await goneBack(await windowOpens())).answer)).toBe(NOT_YET)

    // Started again, the app has the details: the values go in at once.
    await appStarts()
    expect(lineOf((await goneBack(await windowOpens())).answer)).toBe(DONE)
    expect(bookings()).toEqual(ALL_BACK)
  })

  test('is refused, the app left as it is, when the app refuses the files', async () => {
    await appRuns({ reloadsOnSave: true })
    const history = await windowOpens()
    const lines = history.entries()
    const kept = await keptFiles()
    const refuses = watch(state.dir, () => {
      void readFile(appFile(), 'utf-8').then((text) => {
        if (text !== WITH) return
        refuses.close()
        const at = new Date().toISOString()
        const lastReload = { at, durationMs: 1, outcome: 'kept' as const, findings: [] }
        void status({ seq: 2, state: 'rejected', reloadsOnSave: true, lastReload })
      })
    })
    expect((await goneBack(history)).answer).toEqual(REFUSED)
    expect(await readFile(appFile(), 'utf-8')).toBe(WITHOUT)
    expect(history.entries()).toEqual(lines)
    expect(await keptFiles()).toEqual(kept)

    // The values are still there for a going back that the app takes.
    await rm(join(state.dir, 'lock'), { recursive: true })
    expect(lineOf((await goneBack(history)).answer)).toBe(DONE)
    expect(bookings()).toEqual(ALL_BACK)
  })
})

describe('a going back with no app running', () => {
  const OTHER = Bun.randomUUIDv5('another change', 'url')
  const ROOMS = `${WITHOUT}  - id: 2
    name: rooms
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text }
`

  test('is refused, the app left as it is, when the app would not start once back', async () => {
    await writeFile(appFile(), ROOMS)
    await changed(OTHER, 'Removed the rooms.', WITHOUT)
    // Something of her own took the name in the database, which no reading of it foresees.
    inDatabase('CREATE INDEX rooms ON bookings (client)')

    const history = await windowOpens()
    const [lines, kept] = [history.entries(), await keptFiles()]
    expect((await goneBack(history, OTHER)).answer).toEqual(REFUSED)
    expect(await readFile(appFile(), 'utf-8')).toBe(WITHOUT)
    expect(history.entries()).toEqual(lines)
    expect(await keptFiles()).toEqual(kept)
    // The app still starts.
    await appStarts()
    expect(inDatabase('SELECT client FROM bookings')).toHaveLength(3)
  })

  test('is made when the database is out of reach or not there yet: nothing refused it', async () => {
    // A folder stands where the database is named: it cannot be opened.
    const away = join(state.dir, 'away')
    await mkdir(away)
    for (const place of [away, join(state.dir, 'not-there.db')]) {
      await writeFile(join(state.dir, '.env'), `DATABASE_URL=file:${place}\n`)
      expect(lineOf((await goneBack(await windowOpens())).answer)).toBe(NOT_YET)
      expect(await readFile(appFile(), 'utf-8')).toBe(WITH)
    }
    await writeFile(join(state.dir, '.env'), `DATABASE_URL=file:${join(state.dir, 'records.db')}\n`)
    expect(lineOf((await goneBack(await windowOpens())).answer)).toBe(DONE)
    expect(bookings()).toEqual(ALL_BACK)
  })

  test('is made over a detail that holds nothing, in a kind of thing that lets values go', async () => {
    await changed(OTHER, 'Added the floor.', WITHOUT + FLOOR)
    await appStarts()
    const { asked, answer } = await goneBack(await windowOpens(), OTHER)
    expect(asked).toMatchObject({ card: 'restore', losses: [] })
    expect(lineOf(answer)).toBe('Went back to before: Added the floor.')
    expect(await readFile(appFile(), 'utf-8')).toBe(WITHOUT)
  })

  test('counts and brings back the values of a detail renamed while the app was stopped', async () => {
    await changed(OTHER, 'Added the floor.', WITHOUT + FLOOR)
    await appStarts()
    inDatabase("UPDATE bookings SET floor = 'Second' WHERE client = 'Ada' RETURNING id")
    // The database still has it under the name before: they are read there.
    await writeFile(appFile(), WITHOUT + FLOOR.replace('name: floor', 'name: level'))
    const history = await windowOpens()
    expect((await goneBack(history, OTHER)).asked.losses).toEqual([
      { what: 'floor of bookings', count: 1 },
    ])
    const { asked } = await goneBack(history, history.entries()[0]?.id)
    expect(asked.missing).toEqual([])
    expect(inDatabase("SELECT level FROM bookings WHERE client = 'Ada'")).toEqual([['Second']])
  })
})

describe('a going back in an app whose details have no numbers', () => {
  const ROOM = '      - { name: room, type: single-line-text }\n'
  const NUMBERLESS = `${WITHOUT}  - name: visits
    allowDestructive: true
    fields:
      - { name: guest, type: single-line-text }
${ROOM}      - { name: city, type: single-line-text }
`

  test('puts back a detail that stood between two others, and its values', async () => {
    await writeFile(appFile(), NUMBERLESS)
    await appStarts()
    inDatabase("INSERT INTO visits (guest, room, city) VALUES ('Ada', 'Studio A', 'Lyon')")
    const removal = Bun.randomUUIDv5('the middle removal', 'url')
    await changed(removal, 'Removed the room.', NUMBERLESS.replace(ROOM, ''))
    await appStarts()
    expect(inDatabase('SELECT guest, city FROM visits')).toEqual([['Ada', 'Lyon']])
    const { answer } = await goneBack(await windowOpens(), removal)
    expect(lineOf(answer)).toBe('Went back to before: Removed the room.')
    expect(inDatabase('SELECT guest, room, city FROM visits')).toEqual([
      ['Ada', 'Studio A', 'Lyon'],
    ])
  })
})
