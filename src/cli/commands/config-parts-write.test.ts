/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { CliExit } from '@/cli/runtime/run-command'
import { arrayOf, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { filesOfNewApp, landConfigWrites, planAddedParts } from './config-parts-write'
import type { FileWrite } from './mcp-config-write-commit'

const ROOMS = { name: 'rooms', fields: [{ name: 'title', type: 'single-line-text' }] }

const INLINE = `# The studio
name: studio
tables:
  - name: companies # ours
    fields: [{ name: title, type: single-line-text }]
`

const withTable =
  (table: unknown) =>
  (app: Raw): Raw => ({ ...app, tables: [...arrayOf(app['tables']), table] })

let dir = ''

const put = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(join(dir, path)), { recursive: true })
  await writeFile(join(dir, path), text, 'utf-8')
}

/** The planned files, by path inside the project. */
const byPath = (writes: readonly FileWrite[]): Readonly<Record<string, string | undefined>> =>
  Object.fromEntries(writes.map(({ path, after }) => [relative(dir, path), after]))

/** What a refused plan or write says. */
const refusalOf = async (run: Promise<unknown>): Promise<string> =>
  run.then(
    () => 'not refused',
    (error: unknown) => (error instanceof CliExit ? (error.stderr ?? '') : String(error))
  )

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-config-parts-')))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('planAddedParts', () => {
  test('writes a new table in its own file, the root gaining one line', async () => {
    await put('app.yaml', INLINE)
    const writes = await planAddedParts({
      configPath: join(dir, 'app.yaml'),
      add: withTable(ROOMS),
    })
    const files = byPath(writes)
    expect(files['app.yaml']).toBe(`${INLINE}  - $ref: ./config/tables/rooms.yaml\n`)
    expect(Bun.YAML.parse(files['config/tables/rooms.yaml'] ?? '')).toEqual(ROOMS)
    expect(Object.keys(files)).toHaveLength(2)
  })

  test('names an include of a new part from the file the part is written in', async () => {
    await put('app.yaml', 'name: studio\n')
    await put('_shell.yaml', 'type: container\n')
    const page = { name: 'home', path: '/', components: [{ $ref: './_shell.yaml' }] }
    const writes = await planAddedParts({
      configPath: join(dir, 'app.yaml'),
      add: (app) => ({ ...app, pages: [page] }),
    })
    expect(Bun.YAML.parse(byPath(writes)['config/pages/home.yaml'] ?? '')).toEqual({
      ...page,
      components: [{ $ref: '../../_shell.yaml' }],
    })
  })

  test('names an include from the file that holds the list', async () => {
    await put('app.yaml', 'name: studio\nconnections: { $ref: ./config/connections.yaml }\n')
    await put('config/connections.yaml', '- $ref: ../library/connection/crm.yaml\n')
    await put('library/connection/crm.yaml', 'name: crm\n')
    const writes = await planAddedParts({
      configPath: join(dir, 'app.yaml'),
      add: (app, includeIn) => ({
        ...app,
        connections: [
          ...arrayOf(app['connections']),
          includeIn('connections', 'library/connection/mail.yaml'),
        ],
      }),
    })
    expect(byPath(writes)).toEqual({
      'config/connections.yaml':
        '- $ref: ../library/connection/crm.yaml\n- $ref: ../library/connection/mail.yaml\n',
    })
  })

  test('keeps the text the same change already gave a file', async () => {
    await put('app.yaml', INLINE)
    const edited = INLINE.replace('# ours', '# theirs')
    const writes = await planAddedParts({
      configPath: join(dir, 'app.yaml'),
      edited: new Map([
        [join(dir, 'app.yaml'), edited],
        [join(dir, 'import.yaml'), 'words: {}\n'],
      ]),
      add: withTable(ROOMS),
    })
    const files = byPath(writes)
    expect(files['app.yaml']).toBe(`${edited}  - $ref: ./config/tables/rooms.yaml\n`)
    expect(files['import.yaml']).toBe('words: {}\n')
    expect(writes.find(({ path }) => path.endsWith('app.yaml'))?.before).toBe(INLINE)
  })

  test('takes another name where a file already stands', async () => {
    await put('app.yaml', INLINE)
    await put('config/tables/rooms.yaml', '# kept by hand\n')
    const writes = await planAddedParts({
      configPath: join(dir, 'app.yaml'),
      add: withTable(ROOMS),
    })
    expect(Object.keys(byPath(writes)).toSorted()).toEqual([
      'app.yaml',
      'config/tables/rooms-2.yaml',
    ])
  })

  test('keeps every part inside a JSON config', async () => {
    await put('app.json', '{\n  "name": "studio"\n}\n')
    const writes = await planAddedParts({
      configPath: join(dir, 'app.json'),
      add: withTable(ROOMS),
    })
    expect(Object.keys(byPath(writes))).toEqual(['app.json'])
    expect(JSON.parse(byPath(writes)['app.json'] ?? '')).toEqual({
      name: 'studio',
      tables: [ROOMS],
    })
  })

  test('refuses a list kept outside the folder of the config, naming its file', async () => {
    await put('app/app.yaml', 'name: studio\ntables: { $ref: ../shared.yaml }\n')
    await put('shared.yaml', '- name: companies\n')
    const said = await refusalOf(
      planAddedParts({ configPath: join(dir, 'app/app.yaml'), add: withTable(ROOMS) })
    )
    expect(said).toContain('../shared.yaml')
    expect(said).toContain('nothing was written')
  })
})

describe('filesOfNewApp', () => {
  const HOME = {
    name: 'home',
    path: '/',
    components: [{ type: 'text', content: '# "Yes": it\'s\n  open\n' }, { $ref: 'plan-card' }],
  }

  test('writes each part in its file, the root keeping its first lines and every other key', () => {
    const app = {
      version: '1.0.0',
      name: 'studio',
      design: { colors: { primary: '#0f766e' } },
      tables: [ROOMS],
      pages: [HOME, { ...HOME, name: 'a/b', path: '/b' }],
    }
    const files = filesOfNewApp('# Generated\nname: studio\n', app)
    expect([...(files?.keys() ?? [])].toSorted()).toEqual([
      'app.yaml',
      'config/design.yaml',
      'config/pages/a-b.yaml',
      'config/pages/home.yaml',
      'config/tables/rooms.yaml',
    ])
    expect(files?.get('app.yaml')).toStartWith('# Generated\nname: studio\n')
    expect(Bun.YAML.parse(files?.get('app.yaml') ?? '')).toEqual({
      name: 'studio',
      version: '1.0.0',
      design: { $ref: './config/design.yaml' },
      tables: [{ $ref: './config/tables/rooms.yaml' }],
      pages: [{ $ref: './config/pages/home.yaml' }, { $ref: './config/pages/a-b.yaml' }],
    })
    expect(Bun.YAML.parse(files?.get('config/pages/home.yaml') ?? '')).toEqual(HOME)
  })

  test('keeps an app that holds its name alone in the root as it began', () => {
    const files = filesOfNewApp('# Generated\nname: studio\n', { name: 'studio' })
    expect([...(files ?? [])]).toEqual([['app.yaml', '# Generated\nname: studio\n']])
  })
})

describe('landConfigWrites', () => {
  test('writes nothing when a file changed since it was read, naming it', async () => {
    await put('app.yaml', INLINE)
    const configPath = join(dir, 'app.yaml')
    const writes = await planAddedParts({ configPath, add: withTable(ROOMS) })
    await put('app.yaml', `${INLINE}# saved meanwhile\n`)
    const said = await refusalOf(landConfigWrites(configPath, writes))
    expect(said).toContain('app.yaml changed while the import ran')
    expect(await readFile(configPath, 'utf-8')).toBe(`${INLINE}# saved meanwhile\n`)
    expect(await Bun.file(join(dir, 'config/tables/rooms.yaml')).exists()).toBe(false)
  })
})
