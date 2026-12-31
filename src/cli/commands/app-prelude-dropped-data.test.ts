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
import { writeBackWithData, type FilesPutBack } from './app-prelude-dropped-data'
import type { ChangeVerdict, LiveWatch } from './mcp-config-write-await-live'
import type { ReloadAnswer } from './reload-request'

/** What the open pages would be drawn with, each time the running app is asked to draw them again. */
const state: { dir: string; drawn: readonly unknown[] } = { dir: '', drawn: [] }

const cities = (): readonly unknown[] => {
  const db = new Database(join(state.dir, 'records.db'))
  const rows = db.query('SELECT city FROM companies ORDER BY id').values()
  db.close()
  return rows.flat()
}

const CITY = {
  ...{ table: 'companies', column: 'city', wasGone: true },
  rows: [{ id: 1, value: 'Nantes' }],
}

const FILES: FilesPutBack<never> = {
  write: async () => undefined,
  takeBack: async () => undefined,
  holdsEarlier: () => false,
}

/** A running app that took the files, and answers `answer` when asked to reload. */
const running = (answer: ReloadAnswer | undefined, taken: ChangeVerdict = 'taken'): LiveWatch => ({
  observe: async (configPath) => ({
    ...{ pid: process.pid, configPath, before: undefined, hashBefore: 'before' },
    reloadsOnSave: true,
  }),
  awaitTaken: async () => taken,
  askToReload: async () => {
    state.drawn = [...state.drawn, cities()]
    return answer
  },
})

const context = () => ({
  ...{ appName: 'atelier', projectDir: state.dir, configPath: join(state.dir, 'app.yaml') },
  env: { DATABASE_URL: `file:${join(state.dir, 'records.db')}` },
})

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-dropped-data-unit-'))
  state.drawn = []
  await writeFile(join(state.dir, 'app.yaml'), 'name: atelier\nversion: 1.0.0\n')
  const db = new Database(join(state.dir, 'records.db'))
  db.run('CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT, city TEXT)')
  db.run("INSERT INTO companies (id, name) VALUES (1, 'Lefort')")
  db.close()
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('values that come back while the app runs', () => {
  test('are on the pages already open: they are drawn again once, after the values', async () => {
    expect(await writeBackWithData(context(), [CITY], FILES, running(undefined))).toEqual({
      returned: [CITY],
    })
    expect(state.drawn).toEqual([['Nantes']])
  })

  test('are back once an app that does not say what it read has applied a reload', async () => {
    const older = running(undefined, 'unattributed')
    expect(await writeBackWithData(context(), [CITY], FILES, older)).toEqual({ returned: [CITY] })
    expect(cities()).toEqual(['Nantes'])
  })

  test('are back all the same when the app could not be asked, or answers nothing', async () => {
    const answers: readonly ReloadAnswer[] = [
      { _tag: 'NotSent', cause: new Error('Unknown signal: SIGUSR1') },
      { _tag: 'NoVerdict' },
      { _tag: 'Silent' },
    ]
    for (const answer of answers) {
      expect(await writeBackWithData(context(), [CITY], FILES, running(answer))).toEqual({
        returned: [CITY],
      })
    }
    expect(cities()).toEqual(['Nantes'])
  })

  test('draw nothing again when none went back', async () => {
    expect(await writeBackWithData(context(), [], FILES, running(undefined))).toEqual({
      returned: [],
    })
    const silent = running(undefined, 'silent')
    expect(await writeBackWithData(context(), [CITY], FILES, silent)).toEqual({ returned: [] })
    expect(state.drawn).toEqual([])
  })
})
