/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { placementNote, type PlacementNote } from './mcp-config-write-placement-note'

const COMPANIES = { id: 1, name: 'companies', fields: [] }
const ROOMS = '  - { id: 2, name: rooms, fields: [] }\n'

let dir = ''

const put = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(join(dir, path)), { recursive: true })
  await writeFile(join(dir, path), text, 'utf-8')
}

/** What is said once `content` was written at `path`, over an app that was `appBefore`. */
const noteOf = async (
  path: string,
  content: string,
  { appBefore = { name: 'studio', tables: [COMPANIES] } as unknown, root = 'app.yaml' } = {}
): Promise<PlacementNote | undefined> => {
  await put(path, content)
  return placementNote(
    { appName: 'studio', projectDir: dir, configPath: join(dir, root) },
    { content },
    {
      kind: 'written',
      files: [{ projectDir: dir, absolutePath: join(dir, path), relativePath: path }],
      snapshot: undefined,
      notices: [],
      appBefore,
      madeBefore: {},
    }
  )
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-placement-note-')))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('placementNote', () => {
  test('names the file of each new part, and of none that was there', async () => {
    const content = `name: studio\ndesign: { colors: { primary: '#0f766e' } }\ntables:\n  - { id: 1, name: companies, fields: [] }\n${ROOMS}`
    const said = await noteOf('app.yaml', content)
    expect(said?.parts).toEqual([
      { part: 'design', file: 'config/design.yaml' },
      { part: 'tables: rooms', file: 'config/tables/rooms.yaml' },
    ])
  })

  test('says nothing of a part the root names by its file', async () => {
    await put('config/tables/rooms.yaml', 'id: 2\nname: rooms\nfields: []\n')
    const content =
      'name: studio\ntables:\n  - { id: 1, name: companies, fields: [] }\n  - $ref: ./config/tables/rooms.yaml\n'
    expect(await noteOf('app.yaml', content)).toBeUndefined()
  })

  test('names the next free file when another already stands there', async () => {
    await put('config/tables/rooms.yaml', '# kept by hand\n')
    await put('config/design.yaml', '# kept by hand\n')
    const content = `name: studio\ndesign: { colors: { primary: '#0f766e' } }\ntables:\n${ROOMS}`
    expect((await noteOf('app.yaml', content))?.parts).toEqual([
      { part: 'design', file: 'config/design-2.yaml' },
      { part: 'tables: rooms', file: 'config/tables/rooms-2.yaml' },
    ])
  })

  test('reads a list kept in a file of its own', async () => {
    await put('app.yaml', 'name: studio\ntables: { $ref: ./config/tables.yaml }\n')
    const said = await noteOf(
      'config/tables.yaml',
      '- { id: 1, name: companies, fields: [] }\n- { id: 2, name: rooms, fields: [] }\n'
    )
    expect(said?.parts).toEqual([{ part: 'tables: rooms', file: 'config/tables/rooms.yaml' }])
  })

  test('says nothing of a part written in its own file', async () => {
    await put('app.yaml', 'name: studio\ntables:\n  - $ref: ./config/tables/companies.yaml\n')
    expect(
      await noteOf('config/tables/companies.yaml', 'id: 1\nname: companies\nfields: []\n')
    ).toBeUndefined()
  })

  test('names twenty parts at most, and counts the others', async () => {
    const tables = Array.from(
      { length: 23 },
      (_, index) => `  - { id: ${String(index + 2)}, name: kind_${String(index)}, fields: [] }\n`
    )
    const said = await noteOf('app.yaml', `name: studio\ntables:\n${tables.join('')}`)
    expect(said?.parts).toHaveLength(20)
    expect(said?.note).toContain('3 more')
  })

  test('says nothing for a JSON root, nor when the app before could not be read', async () => {
    const json = '{ "name": "studio", "tables": [{ "id": 2, "name": "rooms", "fields": [] }] }'
    expect(await noteOf('app.json', json, { root: 'app.json' })).toBeUndefined()
    const yaml = `name: studio\ntables:\n${ROOMS}`
    expect(await noteOf('app.yaml', yaml, { appBefore: null })).toBeUndefined()
  })
})
