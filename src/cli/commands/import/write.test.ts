/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { writeMigration } from './write'
import type { ConfigAdditions } from './plan'

const NOTHING: ConfigAdditions = {
  tables: [],
  forms: [],
  automations: [],
  connections: [],
  env: [],
  pages: [],
  buckets: [],
}
const ROOMS = { id: 2, name: 'rooms', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] }
const CLIENTS = `- id: 1
  name: clients
  fields:
    - { id: 1, name: company, type: single-line-text }
`

let root = ''
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'sovrium-import-write-'))
})
afterAll(async () => rm(root, { recursive: true, force: true }))

/** What importing the rooms into an app made of `files` says it wrote. */
const importedInto = async (
  name: string,
  files: Readonly<Record<string, string>>,
  additions: ConfigAdditions,
  envNames: readonly string[] = []
) => {
  const dir = join(root, name)
  await mkdir(join(dir, 'config'), { recursive: true })
  await Promise.all(
    Object.entries(files).map(async ([file, text]) => writeFile(join(dir, file), text, 'utf-8'))
  )
  return writeMigration({
    configPath: join(dir, 'app.yaml'),
    format: 'yaml',
    additions,
    seed: undefined,
    snapshotRoot: undefined,
    envNames,
  })
}

describe('writeMigration', () => {
  test('names the file that holds the list, and not the root it left as it was', async () => {
    const written = await importedInto(
      'list-apart',
      {
        'app.yaml': 'name: studio\ntables: { $ref: ./config/tables.yaml }\n',
        'config/tables.yaml': CLIENTS,
      },
      { ...NOTHING, tables: [ROOMS] }
    )
    expect(written.config).toBeUndefined()
    expect(written.files).toContain('config/tables.yaml')
    expect(written.unchanged).toBe(false)
  })

  test('names the root when it gains a line, and each file beside it', async () => {
    const written = await importedInto(
      'list-inside',
      { 'app.yaml': `name: studio\ntables:\n${CLIENTS.replace(/^/gm, '  ').trimEnd()}\n` },
      { ...NOTHING, tables: [ROOMS] },
      ['CRM_TOKEN']
    )
    expect(written.config).toBe('app.yaml')
    expect(written.files).toEqual(['config/tables/rooms.yaml', '.env.example'])
  })

  test('names nothing when nothing was written', async () => {
    const written = await importedInto('nothing', { 'app.yaml': 'name: studio\n' }, NOTHING)
    expect(written).toMatchObject({ unchanged: true })
    expect(written.config).toBeUndefined()
    expect(written.files).toBeUndefined()
  })
})
