/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readAppParts } from '@/domain/models/app/edit-operation-app-parts-service'
import { createHistory, type History } from './assist-history'
import { readAppFiles } from './assist-history-files'
import { digestOfText } from './config-history-made'
import { writeContextOf } from './mcp-apps-write-context'
import { keepMadeFiles } from './mcp-config-write-made'
import type { ServedApp } from './mcp-apps-list'

/**
 * The History tab of one builder window: a line for each change with its own
 * way back, a going back always asked about first, and what it refuses.
 */

const appText = (read: string) => `name: atelier
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
    permissions:
      read: ${read}
`

/** An automation emailing each new client to an address no account signs in with. */
const EMAILING_THE_ACCOUNTANT = `automations:
  - name: tell-the-accountant
    triggers:
      - { type: record, table: clients, events: [create] }
    actions:
      - name: send_email
        type: email
        operator: send
        props: { to: a@b.c, subject: 'New client {{trigger.data.record.company}}', body: Hello }
`

const state: { dir: string; saved: Readonly<Record<string, string | undefined>> } = {
  dir: '',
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
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-history-unit-'))
  process.env['SOVRIUM_LOCK_DIR'] = join(state.dir, 'lock')
  process.env['SOVRIUM_DATA_DIR'] = join(state.dir, 'data')
  delete process.env['DATABASE_URL']
  await writeFile(join(state.dir, '.env'), `DATABASE_URL=file:${join(state.dir, 'records.db')}\n`)
  const db = new Database(join(state.dir, 'records.db'))
  db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY, company TEXT)')
  db.run("INSERT INTO clients (company) VALUES ('Acme'), ('Globex')")
  db.close()
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

const served = (): ServedApp => ({
  listed: { id: 'atelier', name: 'atelier', folder: 'atelier', reachable: true },
  folder: state.dir,
  configPath: join(state.dir, 'app.yaml'),
  appName: 'atelier',
})

const clientsFile = (): string => join(state.dir, 'config', 'clients.yaml')

const clientsNow = async (): Promise<string> => readFile(clientsFile(), 'utf-8')

const configNow = async (): Promise<string> => readFile(join(state.dir, 'app.yaml'), 'utf-8')

const windowHistory = (): History => createHistory(served(), 'en')

/** Make a change the way the window does: the point first, the write, then its line. */
const changed = async (
  history: History,
  id: string,
  write: () => Promise<unknown>,
  text = `Change ${id}`
): Promise<void> => {
  const before = await history.point()
  await write()
  await history.change(id, text, before)
}

const writeApp = async (text: string): Promise<void> => writeFile(join(state.dir, 'app.yaml'), text)

/** Run statements in the app's own database, as people using the app would change it. */
const inDatabase = (...statements: readonly string[]): void => {
  const db = new Database(join(state.dir, 'records.db'))
  statements.forEach((statement) => db.run(statement))
  db.close()
}

/** Ask to go back to before `id`: the card. */
const askedFor = async (history: History, id: string) => {
  const asked = await history.restore(id)
  if (asked.kind !== 'needs-consent') throw new Error(`not asked: ${asked.kind}`)
  return asked
}

/** Go back to before `id`, saying yes to each card. */
const goBackTo = async (history: History, id: string) => {
  const first = await askedFor(history, id)
  const next = await history.restore(id, first.planHash)
  return next.kind === 'needs-consent' ? history.restore(id, next.planHash) : next
}

const refusalOf = async (history: History, id: string): Promise<string> => {
  const answer = await history.restore(id)
  return answer.kind === 'refused' ? answer.text : answer.kind
}

const NOT_ALLOWED =
  'Going back was refused. Nothing was written. Say here what you want changed instead.'

describe('the lines of History', () => {
  test('are one for each change and going back, newest first, each with its own way back', async () => {
    await writeApp(appText('[admin]'))
    const history = windowHistory()
    await changed(history, 'one', async () => writeApp(appText('[member]')))
    await changed(history, 'two', async () => writeApp(appText('[viewer]')), 'Shown\nto viewers')
    const lines = () => history.entries().map(({ kind, canGoBack }) => [kind, canGoBack])
    expect(lines()).toEqual([
      ['change', true],
      ['change', true],
    ])

    expect((await goBackTo(history, 'two')).kind).toBe('restored')
    expect(await configNow()).toBe(appText('[member]'))
    expect(lines()).toEqual([
      ['restore', true],
      ['change', true],
      ['change', true],
    ])
    expect(history.entries()[0]?.text).toBe('Went back to before: Shown')

    // A going back is itself a line to go back to before.
    expect((await goBackTo(history, history.entries()[0]?.id ?? '')).kind).toBe('restored')
    expect(await configNow()).toBe(appText('[viewer]'))
  })

  test('list a stopped request with no way back, and it counts as no change', async () => {
    await writeApp(appText('[admin]'))
    const history = windowHistory()
    await changed(history, 'one', async () => writeApp(appText('[member]')))
    history.stopped('Show the clients to viewers')
    expect(history.entries()[0]).toMatchObject({
      kind: 'stopped',
      text: 'Stopped: Show the clients to viewers',
      canGoBack: false,
    })
    expect((await askedFor(history, 'one')).later).toBe(0)
    expect((await history.restore(history.entries()[0]?.id ?? '')).kind).toBe('unknown')
  })

  test('say how many later changes go too, and a new one asks again', async () => {
    await writeApp(appText('[admin]'))
    const history = windowHistory()
    await changed(history, 'one', async () => writeApp(appText('[member]')))
    const first = await askedFor(history, 'one')
    expect(first).toMatchObject({ card: 'restore', losses: [], later: 0 })
    await changed(history, 'two', async () => writeApp(appText('[viewer]')))
    const again = await history.restore('one', first.planHash)
    expect(again).toMatchObject({ kind: 'needs-consent', later: 1 })
    expect(await configNow()).toBe(appText('[viewer]'))
  })
})

describe('going back over a kind of thing that holds records', () => {
  const SUPPLIERS = `  - id: 2
    name: suppliers
    label: Supplier
    labelPlural: Suppliers
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
    permissions: { read: [admin] }
`

  /** A window that added the suppliers, and the suppliers recorded since. */
  const withSuppliers = async (
    names: readonly string[],
    locale: 'en' | 'fr' = 'en'
  ): Promise<History> => {
    await writeApp(appText('[admin]'))
    const history = createHistory(served(), locale)
    await changed(history, 'add', async () => writeApp(appText('[admin]') + SUPPLIERS))
    inDatabase(
      'CREATE TABLE suppliers (id INTEGER PRIMARY KEY, company TEXT, deleted_at TEXT)',
      ...names.map((name) => `INSERT INTO suppliers (company) VALUES ('${name}')`)
    )
    return history
  }

  const THREE = ['Rungis', 'Metro', 'Biocoop']

  test('is refused at once with their number, and asked about once they are deleted', async () => {
    const history = await withSuppliers(THREE)
    expect(await refusalOf(history, 'add')).toBe(
      'Going back would delete 3 suppliers, and the app keeps them. Nothing was written. Delete them for good in the app first, then go back.'
    )
    expect(await configNow()).toBe(appText('[admin]') + SUPPLIERS)

    inDatabase('DELETE FROM suppliers')
    expect((await askedFor(history, 'add')).card).toBe('restore')
    expect((await goBackTo(history, 'add')).kind).toBe('restored')
    expect(await configNow()).toBe(appText('[admin]'))
  })

  test('is refused in the same words when some were added after the card', async () => {
    const history = await withSuppliers([])
    const asked = await askedFor(history, 'add')
    inDatabase("INSERT INTO suppliers (company) VALUES ('Rungis'), ('Metro')")
    const answer = await history.restore('add', asked.planHash)
    expect(answer.kind === 'refused' && answer.text).toBe(
      'Going back would delete 2 suppliers, and the app keeps them. Nothing was written. Delete them for good in the app first, then go back.'
    )
    expect(await configNow()).toBe(appText('[admin]') + SUPPLIERS)
  })

  test('says which are in the trash, where the list does not show them', async () => {
    const history = await withSuppliers(THREE)
    inDatabase("UPDATE suppliers SET deleted_at = '2026-12-27' WHERE company <> 'Metro'")
    expect(await refusalOf(history, 'add')).toStartWith(
      'Going back would delete 3 suppliers (2 in the trash), and the app keeps them.'
    )
    inDatabase("DELETE FROM suppliers WHERE company <> 'Rungis'")
    expect(await refusalOf(history, 'add')).toBe(
      'Going back would delete 1 supplier (in the trash), and the app keeps it. Nothing was written. Delete it for good in the app first, then go back.'
    )
  })

  test('says so in French', async () => {
    const history = await withSuppliers(THREE, 'fr')
    expect(await refusalOf(history, 'add')).toBe(
      'Revenir en arrière supprimerait 3 suppliers, et l’app les garde. Rien n’a été écrit. Supprime-les d’abord définitivement dans l’app, puis reviens en arrière.'
    )
    inDatabase("UPDATE suppliers SET deleted_at = '2026-12-27' WHERE company = 'Rungis'")
    expect(await refusalOf(history, 'add')).toContain('3 suppliers (dont 1 dans la corbeille), et')
    inDatabase("DELETE FROM suppliers WHERE company <> 'Rungis'")
    expect(await refusalOf(history, 'add')).toBe(
      'Revenir en arrière supprimerait 1 supplier (dans la corbeille), et l’app garde cette fiche. Rien n’a été écrit. Supprime-la d’abord définitivement dans l’app, puis reviens en arrière.'
    )
  })

  test.each([
    ['en', 'Going back would delete suppliers, and the app keeps them. Nothing was written.'],
    [
      'fr',
      'Revenir en arrière supprimerait des suppliers, et l’app les garde. Rien n’a été écrit.',
    ],
  ] as const)('gives no number when there are too many to count (%s)', async (locale, words) => {
    const history = await withSuppliers([], locale)
    inDatabase(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i <= 10000)
       INSERT INTO suppliers (company) SELECT 'Supplier ' || i FROM n`
    )
    expect(await refusalOf(history, 'add')).toStartWith(words)
  })
})

describe('going back to an app that opened records to anyone', () => {
  test('asks on the opening card, and goes back on its yes', async () => {
    await writeApp(appText('all'))
    const history = windowHistory()
    await changed(history, 'hide', async () => writeApp(appText('[admin]')))

    const asked = await askedFor(history, 'hide')
    expect(asked.card).toBe('open-to-anyone')
    expect(asked.losses).toEqual([{ what: 'clients', count: 2 }])
    expect(await configNow()).toBe(appText('[admin]'))

    expect((await history.restore('hide', asked.planHash)).kind).toBe('restored')
    expect(await configNow()).toBe(appText('all'))
  })

  test('asks about a kind of thing with no records yet too', async () => {
    const db = new Database(join(state.dir, 'records.db'))
    db.run('DELETE FROM clients')
    db.close()
    await writeApp(appText('all'))
    const history = windowHistory()
    await changed(history, 'hide', async () => writeApp(appText('[admin]')))
    const asked = await askedFor(history, 'hide')
    expect(asked.card).toBe('open-to-anyone')
    expect(asked.losses).toEqual([{ what: 'clients', count: 0 }])
    expect(await configNow()).toBe(appText('[admin]'))
  })
})

describe('going back to an app that acts by itself', () => {
  test('asks on the send card when it sends records outside', async () => {
    await writeApp(appText('all') + EMAILING_THE_ACCOUNTANT)
    const history = windowHistory()
    await changed(history, 'stop', async () => writeApp(appText('[admin]')))
    const asked = await askedFor(history, 'stop')
    expect(asked.card).toBe('send-outside')
    expect(asked.found?.sent).toHaveLength(1)
    expect(asked.found?.opened).toEqual([{ what: 'clients', count: 2 }])
    expect(await configNow()).toBe(appText('[admin]'))
  })

  test('asks once, on its own card, when it only takes an automation away', async () => {
    await writeApp(appText('[admin]'))
    const history = windowHistory()
    await changed(history, 'add', async () =>
      writeApp(appText('[admin]') + EMAILING_THE_ACCOUNTANT)
    )
    const asked = await askedFor(history, 'add')
    expect(asked).toMatchObject({ card: 'restore', losses: [] })
    expect(asked.found).toBeUndefined()
    expect((await history.restore('add', asked.planHash)).kind).toBe('restored')
    expect(await configNow()).toBe(appText('[admin]'))
  })
})

describe('an app kept in many files and two languages', () => {
  const ROOT = `name: atelier
version: 1.0.0
languages: { $ref: ./config/languages.yaml }
tables:
  - $ref: ./config/clients.yaml
`
  const LANGUAGES = `default: en
supported:
  - { code: en, locale: en-GB, label: English }
  - { code: fr, locale: fr-FR, label: Français }
translations:
  en: { many: Customers, company: Company }
  fr: { many: Entreprises, company: Société }
`
  const CLIENTS = `id: 1
name: clients
labelPlural: '$t:many'
fields:
  - { id: 1, name: company, label: '$t:company', type: single-line-text }
permissions: { read: [admin] }
`
  const ALONE = `name: atelier\nversion: 1.0.0\n`
  const CHANGED = CLIENTS.replace('$t:many', 'Accounts')

  beforeEach(async () => {
    await mkdir(join(state.dir, 'config'))
    await writeApp(ROOT)
    await writeFile(join(state.dir, 'config', 'languages.yaml'), LANGUAGES)
    await writeFile(clientsFile(), CLIENTS)
  })

  test('keeps the names of the whole app, before the request', async () => {
    const history = windowHistory()
    await history.noteNames()
    await writeFile(clientsFile(), CLIENTS.replace('$t:many', 'Later'))
    const [clients] = readAppParts(history.namesAsOf()).entities
    expect(clients?.display).toBe('Customers')
    expect(clients?.fields.map((field) => field.display)).toEqual(['Company'])
  })

  test('leaves out of what the AI is told a part kept in a hidden file', async () => {
    await writeFile(
      join(state.dir, 'config', '.private.yaml'),
      'id: 2\nname: salaries\nfields: [{ id: 1, name: amount, type: decimal }]\n'
    )
    await writeApp(`${ROOT}  - $ref: ./config/.private.yaml\n`)
    const history = windowHistory()
    await history.noteNames()
    expect(JSON.stringify(history.namesAsOf())).not.toContain('salaries')
    expect(readAppParts(history.namesAsOf()).entities).toHaveLength(1)
  })

  test('goes back to every file, one deleted since included', async () => {
    const history = windowHistory()
    await changed(history, 'move', async () => {
      await rm(clientsFile())
      await writeApp(ALONE)
    })
    expect((await goBackTo(history, 'move')).kind).toBe('restored')
    expect(await configNow()).toBe(ROOT)
    expect(await clientsNow()).toBe(CLIENTS)
  })

  test('puts a file back with the permissions it has', async () => {
    if (process.platform === 'win32') return
    await chmod(clientsFile(), 0o640)
    const history = windowHistory()
    await changed(history, 'rename', async () => writeFile(clientsFile(), CHANGED))
    expect((await goBackTo(history, 'rename')).kind).toBe('restored')
    expect(await clientsNow()).toBe(CLIENTS)
    expect((await stat(clientsFile())).mode & 0o777).toBe(0o640)
  })

  /** A change adding `config/notes.yaml`, created by a request. */
  const addNotes = async (history: History): Promise<string> => {
    const notes = join(state.dir, 'config', 'notes.yaml')
    const text = 'id: 2\nname: notes\nfields: [{ id: 1, name: body, type: long-text }]\n'
    await changed(history, 'notes', async () => {
      await writeFile(notes, text)
      await writeApp(`${ROOT}  - $ref: ./config/notes.yaml\n`)
      await keepMadeFiles(writeContextOf(served(), join(state.dir, 'app.yaml')), {
        'config/notes.yaml': digestOfText(text),
      })
    })
    return notes
  }

  test('takes away the file a request created since', async () => {
    const history = windowHistory()
    const notes = await addNotes(history)
    expect((await goBackTo(history, 'notes')).kind).toBe('restored')
    expect(existsSync(notes)).toBe(false)
    expect(await configNow()).toBe(ROOT)
  })

  test('is refused when somebody changed that file since, and leaves it', async () => {
    const history = windowHistory()
    const notes = await addNotes(history)
    const hers = `${await readFile(notes, 'utf-8')}# hers now\n`
    await writeFile(notes, hers)
    expect(await refusalOf(history, 'notes')).toContain('was changed outside this chat')
    expect(await readFile(notes, 'utf-8')).toBe(hers)
  })

  test('is refused into an app that reads a file of a hidden folder or a protected place', async () => {
    for (const path of ['config/.kit/pages.yaml', 'data/pages.yaml']) {
      await mkdir(join(state.dir, path, '..'), { recursive: true })
      await writeFile(join(state.dir, path), '[]\n')
      await writeApp(`${ROOT}pages: { $ref: ./${path} }\n`)
      const history = windowHistory()
      await changed(history, 'drop', async () => writeApp(ROOT))
      expect(await refusalOf(history, 'drop')).toBe(NOT_ALLOWED)
      expect(await configNow()).toBe(ROOT)
    }
  })

  test('is refused through a link leading out of the project, and writes nothing there', async () => {
    const elsewhere = join(state.dir, '..', `${basename(state.dir)}-elsewhere.yaml`)
    await writeFile(elsewhere, CHANGED)
    try {
      const history = windowHistory()
      await changed(history, 'move', async () => {
        await rm(clientsFile())
        await writeApp(ALONE)
      })
      await symlink(elsewhere, clientsFile())
      expect(await refusalOf(history, 'move')).toBe(NOT_ALLOWED)
      expect(await configNow()).toBe(ALONE)
      expect(await readFile(elsewhere, 'utf-8')).toBe(CHANGED)
      const files = await readAppFiles({
        appName: 'atelier',
        projectDir: state.dir,
        configPath: join(state.dir, 'app.yaml'),
        readsBeyondProject: true,
        env: {},
      })
      expect(Object.keys(files ?? {})).not.toContain('config/clients.yaml')
    } finally {
      await rm(elsewhere, { force: true })
    }
  })

  test('never writes a file of a shared folder, which other apps read too', async () => {
    const kit = `${state.dir}-kit`
    await mkdir(kit)
    const design = join(kit, 'design.yaml')
    await writeFile(design, '{}\n')
    const sharing = `${ROOT}sharedFolders: [../${basename(kit)}]\ndesign: { $ref: ../${basename(kit)}/design.yaml }\n`
    try {
      await writeApp(sharing)
      const history = windowHistory()
      await changed(history, 'version', async () => writeApp(sharing.replace('1.0.0', '2.0.0')))
      await writeFile(design, '{ } # theirs\n')
      expect((await goBackTo(history, 'version')).kind).toBe('restored')
      expect(await configNow()).toBe(sharing)
      expect(await readFile(design, 'utf-8')).toBe('{ } # theirs\n')
    } finally {
      await rm(kit, { recursive: true, force: true })
    }
  })

  test('says so in the language of the window', async () => {
    const history = createHistory(served(), 'fr')
    await changed(history, 'move', async () => writeApp(ALONE))
    await rm(join(state.dir, 'app.yaml'))
    expect(await refusalOf(history, 'move')).toStartWith('L’app n’a pas pu être lue.')
    history.stopped('Ajoute les fournisseurs')
    expect(history.entries()[0]?.text).toBe('Arrêté : Ajoute les fournisseurs')
  })

  describe('opened again', () => {
    const YESTERDAY = {
      id: 'yesterday',
      at: '2026-12-18T17:02:00Z',
      text: 'Rename the app',
      counts: { clients: 2 },
    }
    const CARD = {
      at: '2026-12-18T17:03:00Z',
      type: 'change',
      turnId: 't',
      text: 'Renamed the app.',
      checkpointId: 'yesterday',
    }
    const holding = (configText: string) => ({
      save: async () => {},
      load: async () => [{ ...YESTERDAY, configText }],
      drop: async () => {},
      keepOnly: async () => {},
      saveValues: async () => {},
      values: async () => [],
    })

    test('names no loss for a point kept by a version that saved the root file alone', async () => {
      const history = windowHistory()
      await history.open(holding(ROOT.replace('atelier', 'studio')), [CARD])
      const asked = await askedFor(history, 'yesterday')
      expect(asked).toMatchObject({ card: 'restore', losses: [], later: 0 })
      expect((await history.restore('yesterday', asked.planHash)).kind).toBe('restored')
      expect(await configNow()).toContain('name: studio')
    })

    test('refuses to go back to a saved root file the app would not load with', async () => {
      const history = windowHistory()
      await history.open(holding(ROOT), [CARD])
      await rm(clientsFile())
      await writeApp(ALONE)
      expect(await refusalOf(history, 'yesterday')).toBe(NOT_ALLOWED)
      expect(await configNow()).toBe(ALONE)
    })
  })
})
