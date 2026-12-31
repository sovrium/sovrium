/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cpSync, rmSync, watch } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { applyDatabaseMigrations } from './app-prelude'
import { openCheckpointStore, type CheckpointStore } from './assist-checkpoints'
import { createHistory, type History } from './assist-history'
import { digestOfText } from './config-history-made'
import { writeContextOf } from './mcp-apps-write-context'
import { buildConfigWriteOperations } from './mcp-config-write'
import { WRITE_LOCK_NAME } from './mcp-config-write-lock'
import type { TakenByWrite } from './app-prelude-dropped-data'
import type { BuilderLocale } from './assist-provider'
import type { ServedApp } from './mcp-apps-list'

/**
 * Sovrium ended at any moment of a change or of a going back: the disk as it is
 * after each step is copied, and a later window opened on every copy. Whichever
 * it is, nothing recorded before is out of reach.
 */

/** `root` holds the app in `app` and its History in `kept`; `copies`, the disk after each step. */
const state: {
  home: string
  root: string
  copies: ReadonlyArray<{ readonly step: string; readonly root: string }>
  saved: Readonly<Record<string, string | undefined>>
} = { home: '', root: '', copies: [], saved: {} }

const ENV_KEYS = ['SOVRIUM_LOCK_DIR', 'SOVRIUM_DATA_DIR', 'DATABASE_URL'] as const

const ADDED = Bun.randomUUIDv5('the phone', 'url')
const REMOVED = Bun.randomUUIDv5('the note', 'url')

const NOTE = `      - { id: 2, name: note, label: Note, type: single-line-text }\n`
const PHONE = `      - { id: 3, name: phone, label: Phone, type: single-line-text }\n`

const appWith = (details: string): string => `name: atelier
version: 1.0.0
tables:
  - id: 1
    name: clients
    allowDestructive: true
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
${details}`

const appFile = (): string => join(state.root, 'app', 'app.yaml')

const served = (): ServedApp => ({
  listed: { id: 'atelier', name: 'atelier', folder: 'atelier', reachable: true },
  folder: join(state.root, 'app'),
  configPath: appFile(),
  appName: 'atelier',
})

const databaseUrl = (): string => `file:${join(state.root, 'app', 'records.db')}`

const inDatabase = (statement: string): readonly unknown[] => {
  const db = new Database(join(state.root, 'app', 'records.db'))
  const rows = db.query(statement).values()
  db.close()
  return rows.flat()
}

/** Bring the database to the app as its file holds it, as its next start does. */
const appStarts = async (): Promise<void> => {
  const decoded = decodeAppConfigObject(Bun.YAML.parse(await readFile(appFile(), 'utf-8')), {})
  if (!decoded.valid) throw new Error('the app does not decode')
  await applyDatabaseMigrations(
    decoded.app,
    { authoredTableIds: decoded.authoredTableIds },
    { DATABASE_URL: databaseUrl() }
  )
}

/** Work on the disk at `root`: the app there, its database and its History. */
const on = async (root: string): Promise<void> => {
  state.root = root
  const lock = join(root, 'lock')
  process.env['SOVRIUM_LOCK_DIR'] = lock
  process.env['SOVRIUM_DATA_DIR'] = join(root, 'data')
  await writeFile(
    join(root, 'app', '.env'),
    `DATABASE_URL=${databaseUrl()}\nSOVRIUM_LOCK_DIR=${lock}\n`
  )
}

/** The disk as Sovrium would leave it if it ended after `step`, the app that runs gone with it. */
const stopAfter = (step: string): void => {
  const root = join(state.home, `copy-${String(state.copies.length)}`)
  cpSync(state.root, root, { recursive: true })
  // This process still lives: a lock of a program that ended would hold nothing.
  rmSync(join(root, 'lock'), { recursive: true, force: true })
  rmSync(join(root, 'app', WRITE_LOCK_NAME), { force: true })
  state.copies = [...state.copies, { step, root }]
}

/** The store, the disk copied after each thing it writes. */
const copying = (store: CheckpointStore, nameOf: (id: string) => string): CheckpointStore => ({
  ...store,
  saveValues: async (id, copies) => {
    await store.saveValues(id, copies)
    stopAfter(`the values of ${nameOf(id)}`)
  },
  save: async (checkpoint) => {
    if (nameOf(checkpoint.id) === 'the note') stopAfter('the values are back')
    await store.save(checkpoint)
    stopAfter(`the ${checkpoint.unfinished === true ? 'mark' : 'line'} of ${nameOf(checkpoint.id)}`)
  },
})

const storeOf = async (): Promise<CheckpointStore> =>
  openCheckpointStore(join(state.root, 'kept'), Date.now())

const windowOpens = async (
  locale: BuilderLocale = 'en',
  store?: CheckpointStore
): Promise<History> => {
  const history = createHistory(served(), locale)
  await history.open(store ?? (await storeOf()), [])
  return history
}

/** Write the app as a request does; its line is left to the caller. */
const written = async (history: History, id: string, content: string) => {
  const before = await history.point()
  const kept: { taken: TakenByWrite | undefined } = { taken: undefined }
  const answer = await buildConfigWriteOperations({
    ...writeContextOf(served(), appFile()),
    keepTaken: async (taken) => {
      kept.taken = taken
      await history.starting(id, before, taken)
    },
  }).writeFile({
    path: 'app.yaml',
    content,
    expectedSha: digestOfText(await readFile(appFile(), 'utf-8')),
    acknowledgeDataLoss: true,
  })
  expect(answer.kind).toBe('result')
  return { before, taken: kept.taken }
}

const goneBack = async (history: History, id: string): Promise<void> => {
  const asked = await history.restore(id)
  if (asked.kind !== 'needs-consent') throw new Error(`${state.root}: ${JSON.stringify(asked)}`)
  const answer = await history.restore(id, asked.planHash)
  if (answer.kind !== 'restored') throw new Error(`${state.root}: ${JSON.stringify(answer)}`)
}

const texts = (history: History): readonly string[] => history.entries().map(({ text }) => text)

const status = (over: object): Promise<number> =>
  Bun.write(
    join(state.root, 'lock', 'status.json'),
    JSON.stringify({
      ...{ seq: 1, state: 'serving', pid: process.pid, port: 1, configHash: '' },
      ...{ configPath: appFile(), updatedAt: new Date().toISOString(), reloadsOnSave: true },
      ...over,
    })
  )

/**
 * This very process stands for the running app: it takes the files put back, the
 * disk copied around it, and reloads when asked. Answers how to stop it, and the
 * notes the records held each time it was asked.
 */
const appRuns = async (): Promise<{
  readonly stops: () => void
  readonly asked: readonly (readonly unknown[])[]
}> => {
  const asked: (readonly unknown[])[] = []
  const reloads = (): void => {
    asked.push(inDatabase('SELECT note FROM clients ORDER BY id'))
    // Begun once asked: the wait takes no reload already under way for its own.
    const lastReload = { at: new Date().toISOString(), durationMs: 0, outcome: 'success' }
    void status({ seq: 2 + asked.length, lastReload })
  }
  process.on('SIGUSR1', reloads)
  const listener = Bun.listen({
    ...{ hostname: '127.0.0.1', port: 0, socket: { data: () => undefined } },
  })
  await mkdir(join(state.root, 'lock'), { recursive: true })
  await writeFile(
    join(state.root, 'lock', 'lock'),
    JSON.stringify({
      ...{ pid: process.pid, port: listener.port, configHash: '', configPath: appFile() },
    })
  )
  await status({})
  const takes = watch(join(state.root, 'app'), () => {
    void readFile(appFile(), 'utf-8').then(async (text) => {
      if (text.includes('phone') || state.copies.some(({ step }) => step === 'the files')) return
      takes.close()
      stopAfter('the files')
      await appStarts()
      stopAfter('the app took them')
      const lastReload = { at: new Date().toISOString(), durationMs: 1, outcome: 'success' }
      await status({ seq: 2, lastReload })
    })
  })
  return {
    asked,
    stops: () => {
      process.off('SIGUSR1', reloads)
      listener.stop(true)
    },
  }
}

const theChange = (): string => 'the change'

/** A disk with no room left. */
const full = async (): Promise<void> => {
  throw new Error('no space left')
}

const PHONES = ['06 12', null]
const NOTES = ['call back', 'paid']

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

/** A phone added by a change and filled in since, beside the notes. */
beforeEach(async () => {
  state.home = await mkdtemp(join(tmpdir(), 'sovrium-unfinished-unit-'))
  state.copies = []
  await mkdir(join(state.home, 'now', 'app'), { recursive: true })
  await on(join(state.home, 'now'))
  delete process.env['DATABASE_URL']
  await writeFile(appFile(), appWith(NOTE))
  await appStarts()
  inDatabase(
    "INSERT INTO clients (company, note) VALUES ('Acme', 'call back'), ('Birch', 'paid') RETURNING id"
  )
  const history = await windowOpens()
  const { before, taken } = await written(history, ADDED, appWith(NOTE + PHONE))
  await history.change(ADDED, 'Added the phone.', before, taken)
  await appStarts()
  inDatabase("UPDATE clients SET phone = '06 12' WHERE company = 'Acme' RETURNING id")
})

afterEach(async () => {
  await rm(state.home, { recursive: true, force: true })
})

describe('Sovrium ended during a going back', () => {
  test('leaves the way back to all that was recorded, whichever step it had reached', async () => {
    const history = await windowOpens()
    const { before, taken } = await written(history, REMOVED, appWith(PHONE))
    await history.change(REMOVED, 'Removed the note.', before, taken)
    await appStarts()

    const app = await appRuns()
    const nameOf = (id: string): string => (id === REMOVED ? 'the note' : 'the going back')
    await goneBack(await windowOpens('en', copying(await storeOf(), nameOf)), ADDED)
    app.stops()
    expect(inDatabase('SELECT note FROM clients ORDER BY id')).toEqual(NOTES)
    // Asked once, the values in the records: the pages already open show them.
    expect(app.asked).toEqual([NOTES])
    expect(state.copies.map(({ step }) => step)).toEqual([
      'the values of the going back',
      'the mark of the going back',
      'the files',
      'the app took them',
      'the values are back',
      'the line of the note',
      'the values of the note',
      'the values of the going back',
      'the line of the going back',
    ])

    const STOPPED =
      'Going back stopped on the way: Added the phone. Go back to before that change once more to bring everything back.'
    const lines = ['Removed the note.', 'Added the phone.']
    const found = await state.copies.reduce<Promise<readonly (readonly string[])[]>>(
      async (done, { step, root }) => {
        const all = await done
        await on(root)
        const later = await windowOpens()
        const said = texts(later)
        await appStarts()
        const [top] = later.entries()
        if (said.length === 3) await goneBack(later, top?.id ?? '')
        expect([step, inDatabase('SELECT phone FROM clients ORDER BY id')]).toEqual([step, PHONES])
        await goneBack(later, REMOVED)
        expect([step, inDatabase('SELECT note FROM clients ORDER BY id')]).toEqual([step, NOTES])
        expect([step, inDatabase('SELECT phone FROM clients ORDER BY id')]).toEqual([step, PHONES])
        return [...all, said]
      },
      Promise.resolve([])
    )
    const unfinished = [STOPPED, ...lines]
    expect(found).toEqual([
      lines,
      lines,
      ...Array.from({ length: 6 }, () => unfinished),
      ['Went back to before: Added the phone.', ...lines],
    ])
  }, 60_000)

  test('is said in the language of the window, and stays a line once gone back on', async () => {
    const quiet = await storeOf()
    const history = await windowOpens('en', {
      ...quiet,
      save: async (each) => {
        // Ended before the line: only what is kept before the files is written.
        if (each.unfinished === true) await quiet.save(each)
      },
    })
    await goneBack(history, ADDED)

    const french = await windowOpens('fr')
    const said =
      'Retour arrêté en chemin : Added the phone. Reviens encore une fois avant ce changement pour que tout soit revenu.'
    expect(texts(french)).toEqual([said, 'Added the phone.'])
    expect(french.entries().every(({ canGoBack }) => canGoBack)).toBe(true)
    await goneBack(french, french.entries()[0]?.id ?? '')
    expect(inDatabase('SELECT phone FROM clients ORDER BY id')).toEqual(PHONES)
    // The app is again as it was before that line, which is not dropped for it.
    expect(texts(await windowOpens())).toEqual([
      'Retour à avant : Retour arrêté en chemin : Added the phone.',
      said,
      'Added the phone.',
    ])
  })
})

describe('Sovrium ended during a change', () => {
  test('lists it with what it took, or nothing when nothing was written', async () => {
    const history = await windowOpens('en', copying(await storeOf(), theChange))
    const { before, taken } = await written(history, REMOVED, appWith(PHONE))
    stopAfter('the files')
    await appStarts()
    stopAfter('the app took them')
    await history.change(REMOVED, 'Removed the note.', before, taken)

    const STOPPED = 'A change was left unfinished. It took 2 note of clients.'
    const expected = [
      ['the values of the change', []],
      ['the mark of the change', []],
      ['the files', [STOPPED]],
      ['the app took them', [STOPPED]],
      ['the values of the change', [STOPPED]],
      ['the line of the change', ['Removed the note.']],
    ] as const
    expect(state.copies.map(({ step }) => step)).toEqual(expected.map(([step]) => step))
    for (const [index, { step, root }] of state.copies.entries()) {
      await on(root)
      const later = await windowOpens()
      const own = expected[index]?.[1] ?? []
      expect([step, texts(later)]).toEqual([step, [...own, 'Added the phone.']])
      await appStarts()
      if (own.length > 0) await goneBack(later, later.entries()[0]?.id ?? '')
      expect([step, inDatabase('SELECT note FROM clients ORDER BY id')]).toEqual([step, NOTES])
    }
  }, 60_000)

  test('leaves nothing behind when it is not made after all', async () => {
    const folder = join(state.root, 'kept', 'checkpoints')
    const kept = (await readdir(folder)).toSorted()
    const history = await windowOpens()
    const before = await history.point()
    const NONE = { took: [], copies: [] }
    await history.starting(REMOVED, before, NONE)
    expect(await readdir(folder)).toHaveLength(kept.length + 1)
    await history.notMade(REMOVED)
    expect((await readdir(folder)).toSorted()).toEqual(kept)

    // The app changed all the same: it is kept, for the next window to list.
    await history.starting(REMOVED, before, NONE)
    await writeFile(appFile(), appWith(PHONE))
    await history.notMade(REMOVED)
    expect(texts(await windowOpens())).toEqual([
      'A change was left unfinished.',
      'Added the phone.',
    ])
  })

  test('is made all the same when its way back cannot be kept', async () => {
    const history = await windowOpens('en', { ...(await storeOf()), save: full, saveValues: full })
    const { before, taken } = await written(history, REMOVED, appWith(PHONE))
    await history.change(REMOVED, 'Removed the note.', before, taken)
    expect(await readFile(appFile(), 'utf-8')).toBe(appWith(PHONE))
    expect(texts(history)).toEqual(['Removed the note.', 'Added the phone.'])
  })
})
