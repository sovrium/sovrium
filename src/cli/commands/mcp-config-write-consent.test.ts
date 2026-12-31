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
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { buildConfigWriteOperations } from './mcp-config-write'
import { findDataLoss, heldChoicesRefusal } from './mcp-config-write-consent'
import { writeConfigFiles } from './mcp-config-write-files'
import type { LastTakenTables } from '@/domain/models/app/tables/last-taken-service'

/**
 * A whole file that adds a choice and leaves out one records hold, at the
 * guarded writer itself, over a SQLite database the project names.
 */

const state = { dir: '' }

const appWith = (rooms: string, gear = 'Drums, Piano', type = 'single-select') => `name: atelier
version: 1.0.0
tables:
  - id: 1
    name: bookings
    allowDestructive: true
    fields:
      - { id: 1, name: client, type: single-line-text }
      - { id: 2, name: room, type: ${type}, options: [${rooms}] }
      - { id: 3, name: gear, type: single-select, options: [${gear}] }
`

const OFFERED = appWith('Studio A, Studio B, Attic')

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

const context = (database = 'records.db') => ({
  appName: 'atelier',
  projectDir: state.dir,
  configPath: join(state.dir, 'app.yaml'),
  env: {
    DATABASE_URL: `file:${join(state.dir, database)}`,
    SOVRIUM_LOCK_DIR: join(state.dir, 'lock'),
    SOVRIUM_DATA_DIR: join(state.dir, 'data'),
  },
})

const write = async (content: string, acknowledgeDataLoss = false, database?: string) =>
  buildConfigWriteOperations(context(database)).writeFile({
    path: 'app.yaml',
    content,
    expectedSha: digest(OFFERED),
    acknowledgeDataLoss,
  })

const messageOf = (outcome: Awaited<ReturnType<typeof write>>): string =>
  outcome.kind === 'refused' ? outcome.message : ''

const onDisk = async () => readFile(join(state.dir, 'app.yaml'), 'utf-8')

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-consent-unit-'))
  const db = new Database(join(state.dir, 'records.db'))
  db.run('CREATE TABLE bookings (id INTEGER PRIMARY KEY, client TEXT, room TEXT, gear TEXT)')
  db.run("INSERT INTO bookings (client, room, gear) VALUES ('Ada', 'Studio A', 'Drums')")
  db.close()
  await writeFile(join(state.dir, 'app.yaml'), OFFERED, 'utf-8')
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('a whole file that adds a choice and leaves out another', () => {
  test('is refused when records hold it, acknowledged or not, and asks for nothing', async () => {
    const swapped = appWith('Studio B, Attic, Garden room')
    for (const acknowledged of [false, true]) {
      const outcome = await write(swapped, acknowledged)
      expect(outcome).toEqual({
        kind: 'refused',
        code: expect.any(Number),
        message:
          'Refused: this write adds Garden room to `bookings.room` and leaves out Studio A, which 1 record holds. ' +
          'Keep Studio A in the list. To take it out, send a write of its own that adds nothing to that list. ' +
          'Nothing was written.',
      })
    }
    expect(await onDisk()).toBe(OFFERED)
  })

  test('is written when nothing holds it', async () => {
    const swapped = appWith('Studio A, Studio B, Garden room')
    expect((await write(swapped)).kind).toBe('result')
    expect(await onDisk()).toBe(swapped)
  })

  test('is refused when its records could not be counted', async () => {
    await writeFile(
      join(state.dir, 'broken.db'),
      'no database at all, only a line of text',
      'utf-8'
    )
    const outcome = await write(appWith('Studio B, Attic, Garden room'), true, 'broken.db')
    expect(messageOf(outcome)).toContain(
      'leaves out Studio A, which an unknown number of records hold.'
    )
  })

  test('is refused for the choice first when it also takes a detail off', async () => {
    const swapped = appWith('Studio B, Attic, Garden room').replace(/ {6}- \{ id: 3.*\n/, '')
    const message = messageOf(await write(swapped, true))
    expect(message).toContain('leaves out Studio A')
    expect(message).not.toContain('acknowledgeDataLoss')
  })

  test('is no refusal when the choice is only written otherwise', async () => {
    const respelled = appWith('studio a, Studio B, Attic, Garden room')
    expect((await write(respelled)).kind).toBe('result')
  })
})

describe('what stays a question', () => {
  test('a list that only leaves a choice out asks with its count, then is done', async () => {
    const alone = appWith('Studio B, Attic')
    expect(messageOf(await write(alone))).toMatch(
      /clears room in 1 record of bookings.*acknowledgeDataLoss/
    )
    expect((await write(alone, true)).kind).toBe('result')
  })

  test('a going back that swaps choices asks as any loss does', async () => {
    const outcome = await writeConfigFiles(context(), {
      files: [
        {
          path: 'app.yaml',
          content: appWith('Studio B, Attic, Garden room'),
          expectedSha: digest(OFFERED),
        },
      ],
      made: {},
    })
    expect(JSON.stringify(outcome)).toContain('acknowledgeDataLoss')
  })
})

const priced = (type: string) => `${OFFERED}      - { id: 4, name: price, type: ${type} }\n`

describe('a whole file that keeps only part of a value', () => {
  test('asks with the count of each, and says apart what it clears', async () => {
    const db = new Database(join(state.dir, 'records.db'))
    db.run('ALTER TABLE bookings ADD COLUMN price NUMERIC')
    db.run("INSERT INTO bookings (client, price) VALUES ('Bix', 19.99), ('Chet', 1.5), ('Dee', 4)")
    db.run("INSERT INTO bookings (client, price) VALUES ('Eva', 240.5)")
    db.close()
    await writeFile(join(state.dir, 'app.yaml'), priced('decimal'), 'utf-8')
    const change = (content: string, acknowledgeDataLoss = false) =>
      buildConfigWriteOperations(context()).writeFile({
        ...{ path: 'app.yaml', content, acknowledgeDataLoss },
        expectedSha: digest(priced('decimal')),
      })
    const whole = messageOf(await change(priced('integer')))
    expect(whole).toStartWith(
      'Refused: this change keeps only part of price in 3 records of bookings: the nearest value the new kind can hold. What it takes is lost'
    )
    expect(messageOf(await change(priced('progress')))).toContain(
      'this change clears price in 1 record of bookings, whose values no longer fit; it also keeps only part of price in 2 records of bookings: the nearest'
    )
    expect((await change(priced('integer'), true)).kind).toBe('result')
  })
})

const list = (column: string, dropped: readonly string[], count: number | null = 2) => ({
  table: 'bookings',
  column,
  count,
  swapped: { added: ['Garden room'], dropped },
})

describe('heldChoicesRefusal()', () => {
  test('names every detail that loses one', () => {
    expect(heldChoicesRefusal([list('room', ['Attic']), list('gear', ['Drums'], 1)])).toBe(
      'Refused: this write adds Garden room to `bookings.room` and leaves out Attic, which 2 records hold; ' +
        'it also adds Garden room to `bookings.gear` and leaves out Drums, which 1 record holds. ' +
        'Keep every one of them in its list. To take one out, send a write of its own that adds nothing to that list. ' +
        'Nothing was written.'
    )
  })

  test('names three choices at most, and how many more', () => {
    const message = heldChoicesRefusal([list('room', ['A', 'B', 'C', 'D', 'E'], null)])
    expect(message).toContain(
      'leaves out A, B, C and 2 more, and an unknown number of records hold at least one of them.'
    )
    expect(message).toContain('Keep every one of them in the list. To take one out,')
  })

  test('says nothing of a detail whose list only leaves choices out', () => {
    expect(
      heldChoicesRefusal([{ table: 'bookings', column: 'room', count: 2, swapped: undefined }])
    ).toBeUndefined()
  })
})

const DETAILS = ['company', 'phone', 'note']

const clientsWith = (...details: readonly string[]) => ({
  tables: [
    {
      id: 1,
      name: 'clients',
      allowDestructive: true,
      fields: details.map((name) => ({
        id: DETAILS.indexOf(name) + 1,
        name,
        type: 'single-line-text',
      })),
    },
  ],
})

const lastTook = (...details: readonly string[]) =>
  ({ kind: 'read', tables: clientsWith(...details).tables }) as unknown as LastTakenTables

/** The clients with their company, then each detail of `more`. */
const tables = (...more: readonly object[]) =>
  clientsWith('company').tables.map((table) => ({ ...table, fields: [...table.fields, ...more] }))

const taken = (held: readonly object[]) =>
  ({ kind: 'read', tables: held }) as unknown as LastTakenTables

describe('findDataLoss', () => {
  test('names what an earlier write took out and the app still holds, and only then', () => {
    const sides = {
      before: { parsed: clientsWith('company', 'note') },
      candidateParsed: clientsWith('company'),
    }
    const both = findDataLoss(sides, lastTook(...DETAILS))
    expect(both.message).toContain('removes note, phone from clients')
    expect(both.message).toContain('What it takes is lost: writing the file back does not bring it')
    expect(both.losses).toMatchObject([{ what: 'note, phone in clients', count: 2 }])

    const alone = findDataLoss(sides, lastTook('company', 'note'))
    expect(alone.message).toContain('removes note from clients')
    expect(alone.message).not.toContain('phone')
  })

  test('names a worked-out detail a write lets go, and leaves it out when an earlier version is put back', () => {
    const town = { id: 5, name: 'town', type: 'formula' }
    const typed = { ...town, type: 'single-line-text' }
    const change = { before: { parsed: { tables: tables(town) } } }
    const back = { ...change, candidateParsed: { tables: tables(typed) } }
    expect(findDataLoss(back, taken(tables(town))).message).toContain('removes town from clients')
    expect(findDataLoss(back, taken(tables(town)), [], true).message).toBeUndefined()

    // What people typed is still named, links kept in a table of their own included.
    const note = { id: 6, name: 'note', type: 'single-line-text' }
    const tags = { id: 7, name: 'tags', type: 'relationship', relationType: 'many-to-many' }
    const held = tables(town, note, tags)
    const sides = { before: { parsed: { tables: held } }, candidateParsed: back.candidateParsed }
    expect(findDataLoss(sides, taken(held), [], true).message).toContain(
      'removes note, tags from clients'
    )
  })
})
