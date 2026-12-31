/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sendsOutside } from '@/application/ports/services/config-edit-workspace'
import { inBoth } from '@/domain/models/app/edit-operation-loss-words-service'
import { buildConfigWriteOperations } from './mcp-config-write'
import { isHeldWrite } from './mcp-config-write-hold'

/**
 * The person's holds at the guarded writer itself: an app whose current file
 * does not load, a sign-up opened on one way in, and a write that would open
 * records again. The records sit in a SQLite database the project names.
 */

const appText = (
  read: string,
  auth = '  strategies:\n    - type: emailAndPassword\n',
  plural = 'Clients',
  automations = ''
) => `name: atelier
version: 1.0.0
auth:
${auth}tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: ${plural}
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
    permissions:
      read: ${read}
${automations}`

const state: { dir: string; saved: Readonly<Record<string, string | undefined>> } = {
  dir: '',
  saved: {},
}

// The snapshot history lands in this test's directory.
const ENV_KEYS = ['SOVRIUM_LOCK_DIR', 'SOVRIUM_DATA_DIR'] as const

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

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

const context = () => ({
  appName: 'atelier',
  projectDir: state.dir,
  configPath: join(state.dir, 'app.yaml'),
  env: {
    DATABASE_URL: `file:${join(state.dir, 'records.db')}`,
    SOVRIUM_LOCK_DIR: join(state.dir, 'lock'),
    SOVRIUM_DATA_DIR: join(state.dir, 'data'),
  },
})

const write = async (content: string) => {
  const current = await readFile(join(state.dir, 'app.yaml'), 'utf-8')
  return buildConfigWriteOperations(context()).writeFile({
    path: 'app.yaml',
    content,
    expectedSha: digest(current),
    acknowledgeDataLoss: false,
  })
}

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-hold-unit-'))
  process.env['SOVRIUM_LOCK_DIR'] = join(state.dir, 'lock')
  process.env['SOVRIUM_DATA_DIR'] = join(state.dir, 'data')
  const db = new Database(join(state.dir, 'records.db'))
  db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY, company TEXT)')
  db.run("INSERT INTO clients (company) VALUES ('Acme'), ('Globex'), ('Initech')")
  db.close()
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('the hold on opening records to anyone', () => {
  test('holds a write over a file that does not load, counting what anyone could reach', async () => {
    await writeFile(join(state.dir, 'app.yaml'), 'name: [unclosed', 'utf-8')
    const outcome = await write(appText('all'))
    expect(outcome.kind).toBe('result')
    const payload = outcome.kind === 'result' ? outcome.payload : undefined
    expect(isHeldWrite(payload)).toBe(true)
    expect(isHeldWrite(payload) ? payload.losses : []).toEqual([{ what: 'clients', count: 3 }])
    expect(await readFile(join(state.dir, 'app.yaml'), 'utf-8')).toBe('name: [unclosed')
  })

  test('holds signed-in reading when one way in opens sign-up', async () => {
    await writeFile(join(state.dir, 'app.yaml'), appText('[admin]'), 'utf-8')
    const magic =
      '  strategies:\n    - type: emailAndPassword\n    - type: magicLink\n      allowSignUp: true\n'
    const outcome = await write(appText('authenticated', magic))
    expect(outcome.kind === 'result' && isHeldWrite(outcome.payload)).toBe(true)
  })

  test('holds a write that would open records to anyone again', async () => {
    await writeFile(join(state.dir, 'app.yaml'), appText('all'), 'utf-8')
    const narrowed = await write(appText('[admin]'))
    expect(narrowed.kind).toBe('result')
    const reopened = await write(appText('all'))
    expect(reopened.kind === 'result' && isHeldWrite(reopened.payload)).toBe(true)
    expect(await readFile(join(state.dir, 'app.yaml'), 'utf-8')).toBe(appText('[admin]'))
  })
})

/** An automation emailing each new client to `to`, an address no account signs in with. */
const emailingClientsTo = (to: string) => `automations:
  - name: tell-the-accountant
    triggers:
      - { type: record, table: clients, events: [create] }
    actions:
      - name: send_email
        type: email
        operator: send
        props: { to: ${to}, subject: 'New client {{trigger.data.record.company}}', body: Hello }
`

describe('what marks a held plan as a send outside the app', () => {
  test('an opening whose words end like a send is not marked as one', async () => {
    // A label the builder wrote earlier, worded like a send.
    const plural = "'Clients sent to a@b.c'"
    await writeFile(join(state.dir, 'app.yaml'), appText('[admin]', undefined, plural), 'utf-8')
    const outcome = await write(appText('all', undefined, plural))
    const payload = outcome.kind === 'result' ? outcome.payload : undefined
    expect(isHeldWrite(payload) ? payload.losses : []).toEqual([
      { what: 'clients sent to a@b.c', count: 3 },
    ])
    expect(sendsOutside(payload)).toBe(false)
  })

  test('a counted send outside the app is marked, and the mark never reaches its JSON', async () => {
    await writeFile(join(state.dir, 'app.yaml'), appText('[admin]'), 'utf-8')
    const outcome = await write(
      appText('[admin]', undefined, 'Clients', emailingClientsTo('a@b.c'))
    )
    const payload = outcome.kind === 'result' ? outcome.payload : undefined
    expect(isHeldWrite(payload)).toBe(true)
    expect(sendsOutside(payload)).toBe(true)
    expect(Object.keys(JSON.parse(JSON.stringify(payload))).sort()).toEqual([
      'losses',
      'planHash',
      'status',
      'summary',
    ])
  })
})

const onNewClient = (step: string) => `automations:
  - name: on-new-client
    triggers:
      - { type: record, table: clients, events: [create] }
    actions:
      - ${step}
`

const cardOf = async (automations: string) => {
  await writeFile(join(state.dir, 'app.yaml'), appText('[admin]'), 'utf-8')
  const outcome = await write(appText('[admin]', undefined, 'Clients', automations))
  const payload = outcome.kind === 'result' ? outcome.payload : outcome.message
  if (!isHeldWrite(payload)) throw new Error(`not held: ${JSON.stringify(payload)}`)
  return { ...payload, marked: sendsOutside(payload) }
}

describe('the card of a whole file adding an automation', () => {
  const FIXED_EMAIL =
    "{ name: tell, type: email, operator: send, props: { to: 'press@gazette.example', subject: Open, body: Come } }"
  const FIXED_POST =
    "{ name: post, type: http, operator: post, props: { url: 'https://hooks.example/in', body: { ping: 'yes' } } }"
  const MARKS =
    "{ name: mark, type: record, operator: update, props: { table: clients, id: '{{trigger.data.record.id}}', data: { company: Acme } } }"
  const HASH =
    '{ name: hash, type: crypto, operator: hash, props: { algorithm: sha256, input: hello } }'
  const STAYS = 'Nothing it does was found to leave the app.'

  test('names where a fixed email or web request goes', async () => {
    const mailed = await cardOf(onNewClient(FIXED_EMAIL))
    expect(mailed.summary).toContain(
      'An automation would send an email to press@gazette.example, outside the app, each time it runs.'
    )
    expect(mailed.losses).toEqual([
      {
        ...inBoth(
          'the same message sent to press@gazette.example',
          'le même message, à press@gazette.example'
        ),
        count: null,
      },
    ])
    // The mark says that records leave: none does here.
    expect(mailed.marked).toBe(false)
    const posted = await cardOf(onNewClient(FIXED_POST))
    expect(posted.summary).toContain('would send a request to hooks.example, outside the app')
    for (const { summary } of [mailed, posted]) expect(summary).not.toContain(STAYS)
  })

  test('says that nothing leaves the app when every step stays inside', async () => {
    expect((await cardOf(onNewClient(MARKS))).summary).toContain(STAYS)
  })

  test('says nothing of it when a step cannot be read', async () => {
    const { summary, losses } = await cardOf(onNewClient(HASH))
    expect(summary).not.toContain(STAYS)
    expect(summary).toContain('Automation added: "on-new-client".')
    expect(losses).toEqual([
      {
        ...inBoth(
          'the automation "on-new-client", added',
          'l’automatisation « on-new-client » (ajout)'
        ),
        count: null,
      },
    ])
  })
})
