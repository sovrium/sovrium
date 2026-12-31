/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { frenchOf } from '@/domain/models/app/edit-operation-loss-words-service'
import { applyDatabaseMigrations } from './app-prelude'
import { openCheckpointStore, type CheckpointStore } from './assist-checkpoints'
import { createHistory, type History } from './assist-history'
import { digestOfText } from './config-history-made'
import { writeContextOf } from './mcp-apps-write-context'
import { loadConfigGraph } from './mcp-config-graph'
import { buildConfigWriteOperations } from './mcp-config-write'
import { keepMadeFiles } from './mcp-config-write-made'
import type { TakenByWrite } from './app-prelude-dropped-data'
import type { ServedApp } from './mcp-apps-list'

/**
 * Going back on a detail that holds values: they are counted, the files put
 * back after the yes let them go, the app takes them, and going back on that
 * brings the values back. In one file or several, whatever took the values:
 * a detail that goes, a choice that goes, another kind of value.
 */

const state: { dir: string; kept: string; saved: Readonly<Record<string, string | undefined>> } = {
  dir: '',
  kept: '',
  saved: {},
}

const ENV_KEYS = ['SOVRIUM_LOCK_DIR', 'SOVRIUM_DATA_DIR', 'DATABASE_URL'] as const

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
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-letting-go-unit-'))
  state.kept = await mkdtemp(join(tmpdir(), 'sovrium-letting-go-kept-'))
  process.env['SOVRIUM_LOCK_DIR'] = join(state.dir, 'lock')
  process.env['SOVRIUM_DATA_DIR'] = join(state.dir, 'data')
  delete process.env['DATABASE_URL']
  await writeFile(join(state.dir, '.env'), `DATABASE_URL=file:${join(state.dir, 'records.db')}\n`)
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
  await rm(state.kept, { recursive: true, force: true })
})

const served = (): ServedApp => ({
  listed: { id: 'atelier', name: 'atelier', folder: 'atelier', reachable: true },
  folder: state.dir,
  configPath: join(state.dir, 'app.yaml'),
  appName: 'atelier',
})

const textOf = async (path: string): Promise<string> => readFile(join(state.dir, path), 'utf-8')

const write = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(join(state.dir, path)), { recursive: true })
  await writeFile(join(state.dir, path), text)
}

/** Bring the database to the app as its files hold it, as its next start does. */
const appStarts = async (): Promise<void> => {
  const { parsed, refSources } = await loadConfigGraph(join(state.dir, 'app.yaml'))
  const decoded = decodeAppConfigObject(parsed, { refSources })
  if (!decoded.valid) throw new Error('the app does not decode')
  await applyDatabaseMigrations(
    decoded.app,
    { authoredTableIds: decoded.authoredTableIds },
    { DATABASE_URL: `file:${join(state.dir, 'records.db')}` }
  )
}

const inDatabase = (statement: string): readonly Readonly<Record<string, unknown>>[] => {
  const db = new Database(join(state.dir, 'records.db'))
  const rows = db.query(statement).all() as readonly Readonly<Record<string, unknown>>[]
  db.close()
  return rows
}

/** The id of the line a test calls `name`: a file is kept only for one a window gives. */
const idOf = (name: string): string => Bun.randomUUIDv5(name, 'url')

/** Write `path` as a request does, listed in History with what it took, the app not started since. */
const changedOnFile = async (history: History, name: string, path: string, text: string) => {
  const before = await history.point()
  const kept: { taken: TakenByWrite | undefined } = { taken: undefined }
  const written = await buildConfigWriteOperations({
    ...writeContextOf(served(), join(state.dir, 'app.yaml')),
    keepTaken: async (taken) => {
      kept.taken = taken
    },
  }).writeFile({
    path,
    content: text,
    expectedSha: digestOfText(await textOf(path)),
    acknowledgeDataLoss: true,
  })
  expect(written.kind).toBe('result')
  await history.change(idOf(name), `Change ${name}`, before, kept.taken)
}

/** The same, the app started on it. */
const changed = async (...change: Parameters<typeof changedOnFile>) => {
  await changedOnFile(...change)
  await appStarts()
}

/** Go back to before `id`, saying yes to the card, whose losses are answered. */
const goneBackOnFile = async (history: History, id: string) => {
  const asked = await history.restore(id)
  if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${JSON.stringify(asked)}`)
  expect((await history.restore(id, asked.planHash)).kind).toBe('restored')
  return { card: asked.card, losses: asked.losses }
}

/** The same, the app started on it. */
const goneBack = async (history: History, id: string) => {
  const answered = await goneBackOnFile(history, id)
  await appStarts()
  return answered
}

const lastLine = (history: History): string => history.entries()[0]?.id ?? ''

const appWith = (fields: string, keys = '') => `# The studio's own app
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    # Who the studio works for
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
${fields}${keys}    permissions: { read: [admin] }
`
const PHONE = `      - { id: 2, name: phone, label: Phone, type: single-line-text }\n`
const CITY = `      - { id: 3, name: city, label: City, type: single-line-text }\n`
const KEY = `    allowDestructive: true\n`

const size = (type: string) => `      - { id: 2, name: size, label: Size, type: ${type} }\n`
const stage = (options: string, more = '') =>
  `      - { id: 2, name: stage, label: Stage, type: single-select, options: [${options}]${more} }\n`

/** The same app, its kind of thing in a file of its own. */
const ROOT = `name: atelier\nversion: 1.0.0\ntables:\n  - $ref: ./config/tables/clients.yaml\n`
const CLIENTS = 'config/tables/clients.yaml'
const clientsWith = (fields: string) => `# Who the studio works for
id: 1
name: clients
label: Client
labelPlural: Clients
fields:
  - { id: 1, name: company, label: Company, type: single-line-text }
${fields}permissions: { read: [admin] }
`
const WITH_PHONE = clientsWith(`  - { id: 2, name: phone, label: Phone, type: single-line-text }\n`)

/** A window of the app, whose History keeps its lines beside the conversation. */
const windowOpens = async (over: Partial<CheckpointStore> = {}): Promise<History> => {
  const history = createHistory(served(), 'en')
  await history.open({ ...(await openCheckpointStore(state.kept, Date.now())), ...over }, [])
  return history
}

const startedWith = async (text: string): Promise<History> => {
  await write('app.yaml', text)
  await appStarts()
  return windowOpens()
}

/** `text` with the key the files put back gain, wherever its table ends. */
const parsedWithKey = (text: string): unknown => {
  const app = Bun.YAML.parse(text) as { readonly tables: ReadonlyArray<object> }
  return { ...app, tables: app.tables.map((table) => ({ ...table, allowDestructive: true })) }
}

describe('going back on a detail that holds values', () => {
  test('deletes them after the yes, and going back on that brings them back', async () => {
    const history = await startedWith(appWith(''))
    await changed(history, 'phone', 'app.yaml', appWith(PHONE))
    inDatabase("INSERT INTO clients (company, phone) VALUES ('Acme', '01'), ('Globex', '02')")

    expect(await goneBack(history, idOf('phone'))).toEqual({
      card: 'data-loss',
      losses: [{ what: 'phone of clients', count: 2 }],
    })
    const text = await textOf('app.yaml')
    expect(Bun.YAML.parse(text)).toEqual(parsedWithKey(appWith('')))
    expect(text).toContain("# The studio's own app\n")
    expect(text).toContain('    # Who the studio works for\n')
    const [acme] = inDatabase('SELECT * FROM clients ORDER BY id')
    expect(acme).toMatchObject({ company: 'Acme' })
    expect(Object.keys(acme ?? {})).not.toContain('phone')

    expect((await goneBack(history, lastLine(history))).card).toBe('restore')
    expect(await textOf('app.yaml')).toBe(appWith(PHONE))
    expect(inDatabase('SELECT phone FROM clients ORDER BY id')).toEqual([
      { phone: '01' },
      { phone: '02' },
    ])
  })

  test('keeps the text of an app whose kind of thing let its values go already', async () => {
    const history = await startedWith(appWith('', KEY))
    await changed(history, 'phone', 'app.yaml', appWith(PHONE, KEY))
    inDatabase("INSERT INTO clients (company, phone) VALUES ('Acme', '01')")
    expect((await goneBack(history, idOf('phone'))).losses).toHaveLength(1)
    expect(await textOf('app.yaml')).toBe(appWith('', KEY))
  })

  test('puts back the text as it was when no value goes', async () => {
    const history = await startedWith(appWith(''))
    await changed(history, 'phone', 'app.yaml', appWith(PHONE))
    inDatabase("INSERT INTO clients (company) VALUES ('Acme')")
    expect((await goneBack(history, idOf('phone'))).card).toBe('restore')
    expect(await textOf('app.yaml')).toBe(appWith(''))
  })

  test('brings back too the values an earlier change it goes over had taken', async () => {
    const NOTES = `      - { id: 3, name: notes, label: Notes, type: single-line-text }\n`
    const history = await startedWith(appWith(NOTES))
    inDatabase("INSERT INTO clients (company, notes) VALUES ('Acme', 'Pays late')")
    await changed(history, 'no-notes', 'app.yaml', appWith('', KEY))
    expect(Object.keys(inDatabase('SELECT * FROM clients')[0] ?? {})).not.toContain('notes')
    await changed(history, 'phone', 'app.yaml', appWith(PHONE, KEY))
    inDatabase("UPDATE clients SET phone = '01'")

    expect((await goneBack(history, idOf('no-notes'))).losses).toEqual([
      { what: 'phone of clients', count: 1 },
    ])
    expect(inDatabase('SELECT notes FROM clients')).toEqual([{ notes: 'Pays late' }])
  })
})

describe('going back on what a detail may hold', () => {
  test('counts the records holding a choice that goes, and clears it after the yes', async () => {
    const history = await startedWith(appWith(stage('Call')))
    await changed(history, 'visit', 'app.yaml', appWith(stage('Call, Visit')))
    inDatabase("INSERT INTO clients (company, stage) VALUES ('Acme', 'Call'), ('Globex', 'Visit')")

    expect(await goneBack(history, idOf('visit'))).toEqual({
      card: 'data-loss',
      losses: [{ what: 'stage of clients', count: 1 }],
    })
    expect(inDatabase('SELECT stage FROM clients ORDER BY id')).toEqual([
      { stage: 'Call' },
      { stage: null },
    ])
    await goneBack(history, lastLine(history))
    expect(inDatabase('SELECT stage FROM clients ORDER BY id')).toEqual([
      { stage: 'Call' },
      { stage: 'Visit' },
    ])
  })

  test('counts the records another kind of value cannot hold', async () => {
    const history = await startedWith(appWith(size('integer')))
    await changed(history, 'text', 'app.yaml', appWith(size('single-line-text')))
    inDatabase("INSERT INTO clients (company, size) VALUES ('Acme', '12'), ('Globex', 'a dozen')")
    expect((await goneBack(history, idOf('text'))).losses).toEqual([
      { what: 'size of clients', count: 1 },
    ])
    expect(inDatabase('SELECT size FROM clients ORDER BY id')).toEqual([
      { size: 12 },
      { size: null },
    ])
  })

  test('counts the values another kind holds only in part, keeps the nearest, and gives them back', async () => {
    const history = await startedWith(appWith(size('integer')))
    await changed(history, 'cents', 'app.yaml', appWith(size('decimal')))
    inDatabase("INSERT INTO clients (company, size) VALUES ('Acme', 2.5), ('Globex', 4)")
    const { card, losses } = await goneBack(history, idOf('cents'))
    expect(card).toBe('data-loss')
    expect(losses).toMatchObject([{ what: 'size of clients (in part)', count: 1 }])
    expect(losses.map(frenchOf)).toEqual(['size of clients (en partie)'])
    expect(inDatabase('SELECT size FROM clients ORDER BY id')).toEqual([{ size: 3 }, { size: 4 }])
    await goneBack(history, lastLine(history))
    expect(inDatabase('SELECT size FROM clients ORDER BY id')).toEqual([{ size: 2.5 }, { size: 4 }])
  })

  test('brings a removed value back to the nearest its earlier kind holds, counted first', async () => {
    const history = await startedWith(appWith(size('integer'), KEY))
    await changed(history, 'cents', 'app.yaml', appWith(size('decimal'), KEY))
    inDatabase("INSERT INTO clients (company, size) VALUES ('Acme', 2.5), ('Globex', 4)")
    await changed(history, 'no-size', 'app.yaml', appWith('', KEY))
    expect(await missingOf(history, 'cents')).toMatchObject([
      { what: 'size of clients (in part)', count: 1 },
    ])
    await goneBack(history, idOf('cents'))
    expect(inDatabase('SELECT size FROM clients ORDER BY id')).toEqual([{ size: 3 }, { size: 4 }])
  })

  test.each([
    ['decimal', 'checkbox', [2.5, 19.99, 1]],
    ['integer', 'checkbox', [42, 7, 1]],
    ['single-line-text', 'multi-select, options: [New, Won]', ['New', 'abc', '12']],
    ['single-line-text', 'date', ['soon', '2026-01-02', '12']],
    ['decimal', 'time', [2.5, 7, 0]],
  ])('gives back every value typed under %s once it became %s', async (typed, between, values) => {
    for (const key of ['', KEY]) {
      await rm(join(state.dir, 'records.db'), { force: true })
      const history = await startedWith(appWith(size(typed), key))
      const rows = values.map((value) => `('Acme', ${JSON.stringify(value).replaceAll('"', "'")})`)
      inDatabase(`INSERT INTO clients (company, size) VALUES ${rows.join(', ')}`)
      await changed(history, 'between', 'app.yaml', appWith(size(between), key))
      const asked = await history.restore(idOf('between'))
      expect(asked).toMatchObject({ kind: 'needs-consent', card: 'restore' })
      await goneBack(history, idOf('between'))
      expect(inDatabase('SELECT size FROM clients ORDER BY id')).toEqual(
        values.map((value) => ({ size: value }))
      )
    }
  })

  test('goes back with the ordinary card when the only values that do not fit are blank', async () => {
    const history = await startedWith(appWith(size('integer')))
    await changed(history, 'text', 'app.yaml', appWith(size('single-line-text')))
    inDatabase("INSERT INTO clients (company, size) VALUES ('Acme', '12'), ('Globex', '')")
    expect(await goneBack(history, idOf('text'))).toEqual({
      card: 'restore',
      losses: [{ what: 'clients', count: 2 }],
    })
    expect(inDatabase('SELECT size FROM clients ORDER BY id')).toEqual([
      { size: 12 },
      { size: null },
    ])
    await goneBack(history, lastLine(history))
    expect(await textOf('app.yaml')).toBe(appWith(size('single-line-text')))
    expect(inDatabase('SELECT size FROM clients ORDER BY id')).toEqual([
      { size: '12' },
      { size: '' },
    ])
  })

  test('is refused at once when each record must hold a choice, and none can take its place', async () => {
    const history = await startedWith(appWith(stage('Call', ', required: true')))
    const now = appWith(stage('Call, Visit', ', required: true'))
    await changed(history, 'visit', 'app.yaml', now)
    inDatabase("INSERT INTO clients (company, stage) VALUES ('Globex', 'Visit')")
    expect(await history.restore(idOf('visit'))).toEqual({
      kind: 'refused',
      text: 'Going back was refused. Nothing was written. Say here what you want changed instead.',
    })
    expect(await textOf('app.yaml')).toBe(now)
  })
})

const HELD = 'phone of clients'

/** An app whose two clients' phones went with a change listed in `history`. */
const withoutPhones = async (over: Partial<CheckpointStore> = {}): Promise<History> => {
  await write('app.yaml', appWith(PHONE))
  await appStarts()
  inDatabase("INSERT INTO clients (company, phone) VALUES ('Acme', '01'), ('Globex', '02')")
  const history = await windowOpens(over)
  await changed(history, 'no-phone', 'app.yaml', appWith('', KEY))
  return history
}

const missingOf = async (history: History, name: string) => {
  const asked = await history.restore(idOf(name))
  if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
  return asked.missing
}

const phones = () => inDatabase('SELECT phone FROM clients ORDER BY id').map(({ phone }) => phone)

/** An app whose four clients have a phone. */
const startedWithPhones = async (): Promise<History> => {
  const history = await startedWith(appWith(PHONE, KEY))
  inDatabase(
    "INSERT INTO clients (company, phone) VALUES ('A', '01'), ('B', '02'), ('C', '03'), ('D', '04')"
  )
  return history
}

/** A colleague writes one again, empties a second, and changes one that goes in the trash. */
const typeSince = (): void => {
  inDatabase("UPDATE clients SET phone = '99' WHERE company = 'A'")
  inDatabase("UPDATE clients SET phone = NULL WHERE company = 'B'")
  inDatabase("UPDATE clients SET phone = '88', deleted_at = 1 WHERE company = 'C'")
}
const TYPED = ['99', null, '88', '04']

describe('what was typed since a change the app has not taken', () => {
  test('stays when the detail it removed is put back, and is not said to be missing', async () => {
    const history = await startedWithPhones()
    await changedOnFile(history, 'no-phone', 'app.yaml', appWith('', KEY))
    typeSince()
    expect(await missingOf(history, 'no-phone')).toEqual([])
    expect(await goneBack(history, idOf('no-phone'))).toEqual({ card: 'restore', losses: [] })
    expect(await textOf('app.yaml')).toBe(appWith(PHONE, KEY))
    expect(phones()).toEqual(TYPED)
    // Once more: the copy of that change is not written later either.
    await goneBack(history, idOf('no-phone'))
    expect(phones()).toEqual(TYPED)
  })

  test('stays under the first name when a new one is gone back on', async () => {
    const history = await startedWithPhones()
    await changedOnFile(
      history,
      'mobile',
      'app.yaml',
      appWith(PHONE.replace('phone, label: Phone', 'mobile, label: Mobile'), KEY)
    )
    typeSince()
    await goneBack(history, idOf('mobile'))
    expect(phones()).toEqual(TYPED)
  })

  test('stays when a choice it dropped is put back', async () => {
    const history = await startedWith(appWith(stage('Call, Visit'), KEY))
    inDatabase("INSERT INTO clients (company, stage) VALUES ('A', 'Visit'), ('B', 'Visit')")
    await changedOnFile(history, 'no-visit', 'app.yaml', appWith(stage('Call'), KEY))
    inDatabase("UPDATE clients SET stage = 'Call' WHERE company = 'A'")
    inDatabase("UPDATE clients SET stage = NULL WHERE company = 'B'")
    await goneBack(history, idOf('no-visit'))
    expect(inDatabase('SELECT stage FROM clients ORDER BY id')).toEqual([
      { stage: 'Call' },
      { stage: null },
    ])
  })

  test('stays when two changes are gone back on in one go', async () => {
    const history = await startedWithPhones()
    await changedOnFile(history, 'no-phone', 'app.yaml', appWith('', KEY))
    await changedOnFile(history, 'city', 'app.yaml', appWith(CITY, KEY))
    typeSince()
    await goneBack(history, idOf('no-phone'))
    expect(phones()).toEqual(TYPED)
  })

  test('stays when they are gone back on one after the other, the last one first', async () => {
    const history = await startedWithPhones()
    await changedOnFile(history, 'no-phone', 'app.yaml', appWith('', KEY))
    await changedOnFile(history, 'city', 'app.yaml', appWith(CITY, KEY))
    typeSince()
    await goneBackOnFile(history, idOf('city'))
    expect(await textOf('app.yaml')).toBe(appWith('', KEY))
    expect(phones()).toEqual(TYPED)
    await goneBack(history, idOf('no-phone'))
    expect(phones()).toEqual(TYPED)
  })

  test('stays apart from what a removal before it took, when the way back stopped in between', async () => {
    const history = await startedWithPhones()
    await changed(history, 'no-phone', 'app.yaml', appWith('', KEY))
    // The files came back and the app took them, the values did not; then it went once more.
    await write('app.yaml', appWith(PHONE, KEY))
    await appStarts()
    expect(phones()).toEqual([null, null, null, null])
    inDatabase("UPDATE clients SET phone = '99' WHERE company = 'A'")
    await changedOnFile(history, 'again', 'app.yaml', appWith('', KEY))
    expect(await missingOf(history, 'no-phone')).toEqual([])
    await goneBack(history, idOf('no-phone'))
    expect(phones()).toEqual(['99', '02', '03', '04'])
  })
})

describe('the values a change took', () => {
  test('come back in a later window, once: a second going back neither writes nor misses them', async () => {
    await withoutPhones()
    const later = await windowOpens()
    expect(await missingOf(later, 'no-phone')).toEqual([])
    await goneBack(later, idOf('no-phone'))
    expect(phones()).toEqual(['01', '02'])

    inDatabase('UPDATE clients SET phone = NULL WHERE id = 1')
    const last = await windowOpens()
    expect(await missingOf(last, 'no-phone')).toEqual([])
    await goneBack(last, idOf('no-phone'))
    expect(phones()).toEqual([null, '02'])
  })

  test('are said not to come back when their copy could not be written, or no store is open', async () => {
    const failing = await withoutPhones({
      saveValues: async () => {
        throw new Error('the disk is full')
      },
    })
    expect(await missingOf(failing, 'no-phone')).toEqual([{ what: HELD, count: 2 }])
    await goneBack(failing, idOf('no-phone'))
    expect(phones()).toEqual([null, null])
    // Told once: a going back made is not told again what it could not bring back.
    expect(await missingOf(failing, 'no-phone')).toEqual([])

    const unopened = createHistory(served(), 'en')
    inDatabase("UPDATE clients SET phone = '03'")
    await changed(unopened, 'again', 'app.yaml', appWith('', KEY))
    expect(await missingOf(unopened, 'again')).toEqual([{ what: HELD, count: 2 }])
  })

  test('are named without a number for a line an earlier version kept', async () => {
    await withoutPhones()
    const store = await openCheckpointStore(state.kept, Date.now())
    const [line] = await store.load()
    const { took: _took, ...earlier } = line!
    await store.save(earlier)
    expect(await missingOf(await windowOpens(), 'no-phone')).toEqual([{ what: HELD, count: null }])
  })

  test('bind the yes: one given before a copy was lost asks again', async () => {
    const history = await withoutPhones()
    const asked = await history.restore(idOf('no-phone'))
    if (asked.kind !== 'needs-consent') throw new Error('not asked')
    await rm(join(state.kept, 'checkpoints', `${idOf('no-phone')}.values.json`))
    expect(await history.restore(idOf('no-phone'), asked.planHash)).toMatchObject({
      kind: 'needs-consent',
      missing: [{ what: HELD, count: 2 }],
    })
  })

  test('are copied nowhere when an AI outside the desktop app makes the change', async () => {
    const history = await startedWith(appWith(PHONE))
    inDatabase("INSERT INTO clients (company, phone) VALUES ('Acme', '01')")
    await buildConfigWriteOperations(
      writeContextOf(served(), join(state.dir, 'app.yaml'))
    ).writeFile({
      path: 'app.yaml',
      content: appWith('', KEY),
      expectedSha: digestOfText(await textOf('app.yaml')),
      acknowledgeDataLoss: true,
    })
    await appStarts()
    const files = [
      ...new Bun.Glob('**/*').scanSync({ cwd: state.dir, dot: true }),
      ...new Bun.Glob('**/*').scanSync({ cwd: state.kept, dot: true }),
    ]
    expect(files.filter((path) => /(data|values)\.json$/.test(path))).toEqual([])
    expect(history.entries()).toEqual([])
  })

  test('take the place of the choice their detail starts with, each record its own', async () => {
    const history = await startedWith(appWith(stage('New, Won', ', default: New')))
    inDatabase("INSERT INTO clients (company, stage) VALUES ('Acme', 'Won'), ('Globex', 'New')")
    await changed(history, 'no-stage', 'app.yaml', appWith('', KEY))
    await goneBack(history, idOf('no-stage'))
    expect(inDatabase('SELECT stage FROM clients ORDER BY id')).toEqual([
      { stage: 'Won' },
      { stage: 'New' },
    ])
  })

  test('go as blank text without being counted, on a detail that goes', async () => {
    const history = await startedWith(appWith(''))
    await changed(history, 'phone', 'app.yaml', appWith(PHONE))
    inDatabase("INSERT INTO clients (company, phone) VALUES ('Acme', '01'), ('Globex', ' ')")
    const asked = await history.restore(idOf('phone'))
    expect(asked).toMatchObject({ card: 'data-loss', losses: [{ what: HELD, count: 1 }] })
    inDatabase('UPDATE clients SET phone = NULL WHERE id = 1')
    expect((await goneBack(history, idOf('phone'))).card).toBe('restore')
    expect(Object.keys(inDatabase('SELECT * FROM clients')[0] ?? {})).not.toContain('phone')
  })

  test('are counted however many records there are', async () => {
    const history = await startedWith(appWith(''))
    inDatabase(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10002)
       INSERT INTO clients (company) SELECT 'Client ' || i FROM n`
    )
    await changed(history, 'phone', 'app.yaml', appWith(PHONE))
    expect((await goneBack(history, idOf('phone'))).losses).toEqual([])
  })
})

describe('going back once an earlier change took a detail out', () => {
  const NOTES = `      - { id: 3, name: notes, label: Notes, type: single-line-text }\n`

  test('names every detail that goes, and goes back on one yes', async () => {
    const history = await startedWith(appWith(PHONE + NOTES, KEY))
    inDatabase("INSERT INTO clients (company, phone, notes) VALUES ('Acme', '01', 'Pays late')")
    // Both were taken out while the app was stopped, then a request put one of them back.
    await write('app.yaml', appWith('', KEY))
    const before = await history.point()
    await write('app.yaml', appWith(NOTES, KEY))
    await history.change(idOf('notes'), 'Added the notes', before)

    expect(await goneBack(history, idOf('notes'))).toEqual({
      card: 'data-loss',
      losses: [
        { what: 'notes of clients', count: 1 },
        { what: 'phone of clients', count: 1 },
      ],
    })
    expect(await textOf('app.yaml')).toBe(appWith('', KEY))
    expect(inDatabase('SELECT * FROM clients').flatMap(Object.keys)).not.toContain('phone')
  })
})

describe('going back on a detail that was worked out since', () => {
  const TOWN = `      - { id: 5, name: town, label: Town, type: single-line-text }\n`
  const WORKED_OUT = `      - { id: 5, name: town, label: Town, type: formula, formula: company, resultType: text }\n`

  test('names no loss when nothing else goes, and brings back what was typed in it', async () => {
    const history = await startedWith(appWith(TOWN, KEY))
    inDatabase("INSERT INTO clients (company, town) VALUES ('Acme', 'Lyon'), ('Globex', 'Nantes')")
    await changed(history, 'town', 'app.yaml', appWith(WORKED_OUT, KEY))

    expect(await goneBack(history, idOf('town'))).toEqual({ card: 'restore', losses: [] })
    expect(await textOf('app.yaml')).toBe(appWith(TOWN, KEY))
    expect(inDatabase('SELECT company, town FROM clients ORDER BY id')).toEqual([
      { company: 'Acme', town: 'Lyon' },
      { company: 'Globex', town: 'Nantes' },
    ])
  })

  test('names on the card the detail people typed that goes, and that one alone', async () => {
    const history = await startedWith(appWith(TOWN, KEY))
    inDatabase("INSERT INTO clients (company, town) VALUES ('Acme', 'Lyon')")
    await changed(history, 'town', 'app.yaml', appWith(WORKED_OUT + PHONE, KEY))
    inDatabase("UPDATE clients SET phone = '01'")

    expect(await goneBack(history, idOf('town'))).toEqual({
      card: 'data-loss',
      losses: [{ what: 'phone of clients', count: 1 }],
    })
    expect(inDatabase('SELECT town FROM clients')).toEqual([{ town: 'Lyon' }])
  })
})

describe('going back on a detail in an app kept in several files', () => {
  test('writes the key in the file that declares the kind of thing, and nowhere else', async () => {
    await write(CLIENTS, clientsWith(''))
    const history = await startedWith(ROOT)
    await changed(history, 'phone', CLIENTS, WITH_PHONE)
    inDatabase("INSERT INTO clients (company, phone) VALUES ('Acme', '01')")

    expect((await goneBack(history, idOf('phone'))).losses).toEqual([
      { what: 'phone of clients', count: 1 },
    ])
    expect(await textOf('app.yaml')).toBe(ROOT)
    const text = await textOf(CLIENTS)
    expect(text).toStartWith('# Who the studio works for\n')
    expect(Bun.YAML.parse(text)).toEqual({
      ...(Bun.YAML.parse(clientsWith('')) as object),
      allowDestructive: true,
    })
    await goneBack(history, lastLine(history))
    expect(await textOf(CLIENTS)).toBe(WITH_PHONE)
    expect(inDatabase('SELECT phone FROM clients')).toEqual([{ phone: '01' }])
  })

  test('still knows a file a request had created as nobody else’s work', async () => {
    const history = await startedWith(`name: atelier\nversion: 1.0.0\n`)
    const context = writeContextOf(served(), join(state.dir, 'app.yaml'))
    const before = await history.point()
    await write(CLIENTS, clientsWith(''))
    await write('app.yaml', ROOT)
    await keepMadeFiles(context, { [CLIENTS]: digestOfText(clientsWith('')) })
    await history.change(idOf('clients'), 'Added clients', before)
    await appStarts()
    await changed(history, 'phone', CLIENTS, WITH_PHONE)
    inDatabase("INSERT INTO clients (company, phone) VALUES ('Acme', '01')")
    await goneBack(history, idOf('phone'))

    const answer = await history.restore(idOf('clients'))
    expect(answer.kind === 'refused' && answer.text).toStartWith(
      'Going back would delete 1 client, and the app keeps it.'
    )
  })
})
