/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { lockFilePathIn } from '@/infrastructure/server/lock-file'
import { readAppStoredNames } from './app-prelude-stored-names'

const state = { dir: '' }

const env = () => ({ SOVRIUM_LOCK_DIR: join(state.dir, 'lock') })

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-app-names-unit-'))
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('readAppStoredNames', () => {
  test('reads the database the project .env names, in that project', async () => {
    const db = new Database(join(state.dir, 'crm.db'))
    db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY, note TEXT)')
    db.close()
    await writeFile(join(state.dir, '.env'), `DATABASE_URL=file:${join(state.dir, 'crm.db')}\n`)
    const names = await readAppStoredNames(state.dir, env())
    expect(names.kind === 'read' && names.relations.get('clients')).toEqual(['id', 'note'])
  })

  test('answers none before the first start, and unread while an instance runs on another', async () => {
    const missing = { ...env(), DATABASE_URL: `file:${join(state.dir, 'missing.db')}` }
    expect(await readAppStoredNames(state.dir, missing)).toEqual({ kind: 'none' })
    await mkdir(join(state.dir, 'lock'), { recursive: true })
    const lock = {
      pid: process.pid,
      port: 3000,
      configHash: '',
      configPath: join(state.dir, 'app.yaml'),
    }
    await writeFile(lockFilePathIn(join(state.dir, 'lock')), JSON.stringify(lock))
    expect(await readAppStoredNames(state.dir, missing)).toEqual({ kind: 'unread' })
  })

  test('answers unread for settings that name no database', async () => {
    const wrong = { ...env(), DATABASE_URL: 'mysql://localhost/crm' }
    expect(await readAppStoredNames(state.dir, wrong)).toEqual({ kind: 'unread' })
  })
})
