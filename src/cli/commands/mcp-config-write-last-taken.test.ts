/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { copyBeforeLoss, type TakenByWrite } from './app-prelude-dropped-data'
import { earlierLosses, takenVersions } from './mcp-config-write-last-taken'
import { candidateOverlay } from './mcp-config-write-target'

const state = { dir: '' }

const DETAILS = ['company', 'phone', 'note', 'city']
const idOf = (name: string): number => DETAILS.indexOf(name) + 1

/** The clients of a studio with `details`, letting their values go when `flagged`. */
const appText = (details: readonly string[], flagged = false): string => `name: atelier
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
${flagged ? '    allowDestructive: true\n' : ''}    fields:
${details.map((name) => `      - { id: ${String(idOf(name))}, name: ${name}, type: single-line-text }\n`).join('')}`

const config = () => join(state.dir, 'app.yaml')

const context = () => ({
  appName: 'atelier',
  projectDir: state.dir,
  configPath: config(),
  env: {
    DATABASE_URL: `file:${join(state.dir, 'app.db')}`,
    SOVRIUM_DATA_DIR: join(state.dir, 'data'),
    SOVRIUM_LOCK_DIR: join(state.dir, 'lock'),
  },
})

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-last-taken-unit-'))
  const db = new Database(join(state.dir, 'app.db'))
  db.run(
    'CREATE TABLE clients (id INTEGER PRIMARY KEY, company TEXT, phone TEXT, note TEXT, city TEXT)'
  )
  db.run(
    "INSERT INTO clients (company, phone, note) VALUES ('Acme', '0102', 'Late'), ('Globex', '0304', NULL)"
  )
  db.run('CREATE TABLE system_schema_checksum (id TEXT PRIMARY KEY, checksum TEXT, schema TEXT)')
  db.query("INSERT INTO system_schema_checksum VALUES ('singleton', 'a', ?)").run(
    JSON.stringify(Bun.YAML.parse(appText(DETAILS)))
  )
  db.close()
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

const parsed = (details: readonly string[]): unknown => Bun.YAML.parse(appText(details))

describe('takenVersions', () => {
  test('is what the database last took, or nothing before the first start', async () => {
    expect(await takenVersions({ kind: 'none' }, {}, {})).toEqual([])
    expect(await takenVersions({ kind: 'read', tables: [] }, {}, {})).toEqual([[]])
  })

  test('is each saved version the change takes from, once, when the database is not read', async () => {
    const versions = [parsed(['company']), parsed(DETAILS), parsed(DETAILS)]
    const unread = { kind: 'unread' as const, versions }
    const current = parsed(['company'])
    const taken = await takenVersions(unread, current, parsed(['company', 'note']))
    expect(taken.map(([table]) => table?.fields.map(({ name }) => name))).toEqual([DETAILS])
    expect(await takenVersions(unread, current, current)).toEqual([])
  })

  test('reads a version that no longer decodes by the names and numbers it holds', async () => {
    const old = {
      tables: [{ id: 1, name: 'clients', fields: [{ id: 3, name: 'note', type: 'gone' }] }],
    }
    const [taken] = await takenVersions(
      { kind: 'unread', versions: [old] },
      parsed(['company']),
      parsed(['company', 'note'])
    )
    expect(taken?.[0]).toMatchObject({ name: 'clients', permissions: { read: ['admin'] } })
  })
})

const toWrite = (content: string) => [{ path: 'app.yaml', content }]

describe('earlierLosses', () => {
  test('names and counts what an earlier change took out, one that holds none left out', async () => {
    await writeFile(config(), appText(['company', 'note']))
    const { losses, covered } = await earlierLosses(context(), toWrite(appText(['company'], true)))
    expect(
      losses.map(({ entity, field, count, allowed }) => [
        entity.name,
        field.display,
        count,
        allowed,
      ])
    ).toEqual([['clients', 'Phone', 2, false]])
    expect(covered).toEqual(
      ['note', 'phone', 'city'].map((name) => JSON.stringify(['clients', name]))
    )
  })

  test('is empty when the change lets nothing go', async () => {
    await writeFile(config(), appText(['company', 'note']))
    expect(await earlierLosses(context(), toWrite(appText(['company', 'note'])))).toEqual({
      losses: [],
      covered: [],
    })
    expect(await earlierLosses(context(), toWrite('tables: ['))).toEqual({
      losses: [],
      covered: [],
    })
  })
})

const STAGE = ['New', 'Won', 'Lost']
const staged = (offered: readonly string[], ...details: readonly string[]): string =>
  `${appText(['company', ...details], true)}      - { id: 9, name: stage, type: single-select, options: [${offered.join(', ')}] }\n`

/** Give each client a stage, in an app whose database last took every one of {@link STAGE}. */
const withStages = (): void => {
  const db = new Database(join(state.dir, 'app.db'))
  db.run('ALTER TABLE clients ADD COLUMN stage TEXT')
  db.run("UPDATE clients SET stage = CASE company WHEN 'Acme' THEN 'Lost' ELSE 'New' END")
  db.query('UPDATE system_schema_checksum SET schema = ?').run(
    JSON.stringify(Bun.YAML.parse(staged(STAGE, 'phone')))
  )
  db.close()
}

describe('earlierLosses, of a choice an earlier change left out', () => {
  test('counts the records that hold it', async () => {
    withStages()
    await writeFile(config(), staged(['New', 'Won'], 'phone'))
    const { losses } = await earlierLosses(context(), toWrite(staged(['New', 'Won'])))
    expect(
      losses.map(({ entity, field, count, allowed }) => [entity.name, field.name, count, allowed])
    ).toEqual([['clients', 'stage', 1, true]])
  })
})

/** What the write of `text` takes, as its line and its copy hold it. */
const takenBy = async (text: string): Promise<TakenByWrite> => {
  const kept: { taken: TakenByWrite | undefined } = { taken: undefined }
  const keepTaken = async (taken: TakenByWrite) => {
    kept.taken = taken
  }
  const overlay = await candidateOverlay(config(), text)
  await copyBeforeLoss({ ...context(), keepTaken }, overlay)
  return kept.taken ?? { took: [], copies: [] }
}

describe('copyBeforeLoss', () => {
  test('keeps the values of every detail that goes, those an earlier change took out included', async () => {
    await writeFile(config(), appText(['company', 'note']))
    const { took, copies } = await takenBy(appText(['company'], true))
    expect(took.map(({ column, what, count, goes }) => [column, what, count, goes])).toEqual([
      ['note', 'note of clients', 1, true],
      ['phone', 'phone of clients', 2, true],
      ['city', 'city of clients', 0, true],
    ])
    expect(copies).toEqual([
      { table: 'clients', column: 'note', rows: [{ id: 1, value: 'Late' }] },
      {
        table: 'clients',
        column: 'phone',
        rows: [
          { id: 1, value: '0102' },
          { id: 2, value: '0304' },
        ],
      },
      { table: 'clients', column: 'city', rows: [] },
    ])
  })

  test('reads a detail given a new name since where the database holds it, and names it as it is now', async () => {
    const renamed = appText(['company', 'phone', 'note', 'city'], true)
    await writeFile(config(), renamed.replace('name: phone', 'name: mobile'))
    const { took, copies } = await takenBy(appText(['company', 'note', 'city'], true))
    expect(took).toMatchObject([{ column: 'mobile', count: 2, what: 'mobile of clients' }])
    expect(copies).toMatchObject([{ table: 'clients', column: 'mobile' }])
    expect(copies[0]?.rows.map(({ value }) => value)).toEqual(['0102', '0304'])
  })

  test('keeps nothing for a change that lets nothing more go', async () => {
    await writeFile(config(), appText(['company', 'note', 'city'], true))
    const { took } = await takenBy(
      appText(['company', 'note', 'city'], true).replace('Client\n', 'Customer\n')
    )
    expect(took).toEqual([])
  })
})
