/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { readSavedConfigs, readSavedVersions } from './config-history-tables'
import { snapshotConfigGraph } from './config-snapshot-history'

const state = { dir: '', history: '' }

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-history-tables-unit-'))
  state.history = join(state.dir, 'data', 'history')
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

/** Save one version of an app made of `files`, the first one its root. */
const save = async (files: Readonly<Record<string, string>>): Promise<string | undefined> => {
  const paths = Object.keys(files).map((name) => join(state.dir, name))
  await Promise.all(
    Object.entries(files).map(([name, text]) => writeFile(join(state.dir, name), text))
  )
  const label = { source: 'boot', message: null } as const
  return snapshotConfigGraph(paths[0] ?? '', paths, label, { dir: state.history })
}

/** A version kept earlier, the `day` of January 2026, holding `file` alone: its name gives its place. */
const kept = async (day: number, file: string, text: string): Promise<string> => {
  const name = `2026-01-0${String(day)}T00-00-00-000Z-0123456789a${String(day)}`
  await mkdir(join(state.history, name), { recursive: true })
  await writeFile(join(state.history, name, file), text)
  return name
}

/** What `read` answers, and the warnings it logged. */
const warnedBy = async <A>(read: () => Promise<A>) => {
  const said = { text: '' }
  const keep = (chunk: string | Uint8Array): boolean => {
    said.text += String(chunk)
    return true
  }
  const spies = [process.stdout, process.stderr].map((stream) =>
    spyOn(stream, 'write').mockImplementation(keep)
  )
  try {
    const answered = await read()
    return { answered, lines: said.text.split('\n').filter((line) => line.includes('Warning')) }
  } finally {
    spies.forEach((spy) => {
      spy.mockRestore()
    })
  }
}

const CLIENTS = 'name: desk\ntables:\n  - { id: 1, name: clients }\n'

describe('readSavedVersions', () => {
  test('answers nothing when the project saved none', async () => {
    expect(await readSavedVersions(state.history)).toBeUndefined()
  })

  test('answers the tables of every version, those kept in a file of their own included', async () => {
    await kept(1, 'app.yaml', CLIENTS)
    const latest = await save({
      'app.yaml': 'name: desk\ntables:\n  - $ref: quotes.yaml\n',
      'quotes.yaml': 'id: 2\nname: quotes\n',
    })
    const saved = await readSavedVersions(state.history)
    expect(saved?.latest).toBe(latest ?? '')
    expect(saved?.versions).toEqual([[{ id: 2, name: 'quotes' }], [{ id: 1, name: 'clients' }]])
  })

  test('leaves out a version it cannot read, and never runs one', async () => {
    await kept(1, 'app.yaml', CLIENTS)
    await kept(2, 'app.ts', "throw new Error('run')\n")
    const broken = await kept(3, 'app.yaml', 'tables: [')
    const { answered } = await warnedBy(async () => readSavedVersions(state.history))
    expect(answered).toEqual({ versions: [[], [{ id: 1, name: 'clients' }]], latest: broken })
  })

  test('says once how many versions it could not read', async () => {
    await kept(1, 'app.yaml', CLIENTS)
    await kept(2, 'app.yaml', 'tables: [')
    await kept(3, 'app.yaml', 'name: [')
    const { answered, lines } = await warnedBy(async () => readSavedConfigs(state.history))
    expect(answered).toEqual([{ name: 'desk', tables: [{ id: 1, name: 'clients' }] }])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('2 saved versions of the app could not be read')
  })
})
