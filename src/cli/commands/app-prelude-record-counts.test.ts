/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { lockFilePathIn } from '@/infrastructure/server/lock-file'
import { appDatabaseEnv, countAppRecords, withTableIds } from './app-prelude-record-counts'

const state = { dir: '' }

const env = () => ({
  DATABASE_URL: `file:${join(state.dir, 'missing.db')}`,
  SOVRIUM_LOCK_DIR: join(state.dir, 'lock'),
})

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-app-counts-unit-'))
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('countAppRecords', () => {
  test('answers none when the named database does not exist and no instance runs', async () => {
    expect(await countAppRecords(state.dir, env(), [{ table: 'clients' }])).toEqual([0])
  })

  test('answers unknown when the named database does not exist while an instance runs', async () => {
    await mkdir(join(state.dir, 'lock'), { recursive: true })
    const lock = {
      pid: process.pid,
      port: 3000,
      configHash: '',
      configPath: join(state.dir, 'app.yaml'),
    }
    await writeFile(lockFilePathIn(join(state.dir, 'lock')), JSON.stringify(lock))
    expect(await countAppRecords(state.dir, env(), [{ table: 'clients' }])).toEqual([null])
  })
})

/** The data directory of an app whose `.env` is `dotenv`, under the environment `given`. */
const dataDirOf = async (dotenv: string, given: Readonly<Record<string, string>>) => {
  await writeFile(join(state.dir, '.env'), dotenv)
  return parseDataDir(await appDatabaseEnv(state.dir, given))
}

describe('appDatabaseEnv', () => {
  test('names the data directory of the project .env, in that project, however it is written', async () => {
    for (const line of [
      'SOVRIUM_DATA_DIR=./data',
      'SOVRIUM_DATA_DIR="./data"',
      "export SOVRIUM_DATA_DIR='data' # kept beside the config",
      'PLACE=data\nSOVRIUM_DATA_DIR=./${PLACE}',
    ]) {
      expect(await dataDirOf(`${line}\n`, {}), line).toBe(join(state.dir, 'data'))
    }
  })

  test('lets the environment given win, an empty value being none', async () => {
    const dotenv = 'SOVRIUM_DATA_DIR=./data\n'
    expect(await dataDirOf(dotenv, { SOVRIUM_DATA_DIR: '/srv/crm' })).toBe('/srv/crm')
    expect(await dataDirOf(dotenv, { SOVRIUM_DATA_DIR: '' })).toBe(join(state.dir, 'data'))
    expect(await dataDirOf('', { SOVRIUM_DATA_DIR: '' })).toBe(join(state.dir, '.sovrium'))
  })

  test('reads the project .env.local over its .env, under the environment given', async () => {
    await writeFile(join(state.dir, '.env.local'), 'SOVRIUM_DATA_DIR=./local-data\n')
    const dotenv = 'SOVRIUM_DATA_DIR=./data\nDATABASE_URL=file:./crm.db\n'
    expect(await dataDirOf(dotenv, {})).toBe(join(state.dir, 'local-data'))
    expect(await dataDirOf(dotenv, { SOVRIUM_DATA_DIR: '/srv/crm' })).toBe('/srv/crm')
    expect((await appDatabaseEnv(state.dir, {}))['DATABASE_URL']).toBe(
      `file:${join(state.dir, 'crm.db')}`
    )
  })

  test('places a database file from the project, whatever names it', async () => {
    await writeFile(join(state.dir, '.env'), 'DATABASE_URL=sqlite:data/crm.db\n')
    const addressIn = async (given: Readonly<Record<string, string>>) =>
      (await appDatabaseEnv(state.dir, given))['DATABASE_URL']
    expect(await addressIn({})).toBe(`file:${join(state.dir, 'data', 'crm.db')}`)
    expect(await addressIn({ DATABASE_URL: '' })).toBe(`file:${join(state.dir, 'data', 'crm.db')}`)
    expect(await addressIn({ DATABASE_URL: 'file:./other.db' })).toBe(
      `file:${join(state.dir, 'other.db')}`
    )
    for (const address of ['file:/srv/crm.db', ':memory:', 'postgres://crm@db.example/crm'])
      expect(await addressIn({ DATABASE_URL: address })).toBe(address)
  })

  test('reads the project settings over those of the folder the command runs in', async () => {
    const caller = join(state.dir, 'caller')
    const project = join(state.dir, 'project')
    await Promise.all([caller, project].map(async (folder) => mkdir(folder)))
    await writeFile(join(caller, '.env'), 'DATABASE_URL=file:./theirs.db\nPLACE=theirs\n')
    const here = process.cwd()
    process.chdir(caller)
    try {
      // What the runtime loaded from the caller's folder before the command started.
      const loaded = { DATABASE_URL: 'file:./theirs.db', PLACE: 'theirs' }
      const read = async (given: Readonly<Record<string, string>>) =>
        (await appDatabaseEnv(project, given))['DATABASE_URL']
      // The project names none: theirs is the one a server started from here runs on.
      expect(await read(loaded)).toBe(`file:${join(process.cwd(), 'theirs.db')}`)
      await writeFile(join(project, '.env'), 'DATABASE_URL=file:./own.db\n')
      const own = `file:${join(project, 'own.db')}`
      expect(await read(loaded)).toBe(own)
      // Read again from its own answer, it says the same.
      expect(await read({ ...loaded, DATABASE_URL: own })).toBe(own)
      // Set in the environment itself, it wins, as at start.
      expect(await read({ DATABASE_URL: 'file:/srv/crm.db' })).toBe('file:/srv/crm.db')
    } finally {
      process.chdir(here)
    }
  })
})

describe('withTableIds()', () => {
  test('gives each kind of thing the number the configuration gives it, an account none', () => {
    const parsed = { tables: [{ id: 4, name: 'customers' }, { name: 'notes' }] }
    expect(
      withTableIds(
        [{ table: 'customers', column: 'phone' }, { table: 'notes' }, { account: 'a@b.example' }],
        parsed
      )
    ).toEqual([
      { table: 'customers', column: 'phone', tableId: 4 },
      { table: 'notes', tableId: undefined },
      { account: 'a@b.example' },
    ])
  })
})
