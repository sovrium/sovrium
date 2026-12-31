/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { writeConfigFiles } from './mcp-config-write-files'
import { readSnapshot } from './mcp-config-write-reading'

/** One change to an app kept in several files: all of its files are written, or none. */

const ROOT = `name: atelier # the studio
version: 1.0.0
tables:
  - $ref: ./config/clients.yaml
`
const CLIENTS = `# Who we work for.
id: 1
name: clients
fields:
  - { id: 1, name: company, label: Company, type: single-line-text }
`
const state = { dir: '' }

const sha = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')
const at = (path: string): string => join(state.dir, 'app', path)
const read = async (path: string): Promise<string> => readFile(at(path), 'utf-8')

const context = () => ({
  appName: 'atelier',
  projectDir: join(state.dir, 'app'),
  configPath: at('app.yaml'),
  env: {
    SOVRIUM_DATA_DIR: join(state.dir, 'data'),
    SOVRIUM_LOCK_DIR: join(state.dir, 'lock'),
    DATABASE_URL: `file:${join(state.dir, 'records.db')}`,
  },
})

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-write-files-'))
  await mkdir(at('config'), { recursive: true })
  await writeFile(at('app.yaml'), ROOT)
  await writeFile(at('config/clients.yaml'), CLIENTS)
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

const RENAMED = CLIENTS.replace('label: Company', 'label: Firm')
const STUDIO = ROOT.replace('name: atelier', 'name: studio')

const both = (clients = RENAMED, clientsSha = sha(CLIENTS)) => ({
  files: [
    { path: 'config/clients.yaml', content: clients, expectedSha: clientsSha },
    { path: 'app.yaml', content: STUDIO, expectedSha: sha(ROOT) },
  ],
})

describe('writeConfigFiles', () => {
  test('writes every file as one change, with one version of the history', async () => {
    const written = await writeConfigFiles(context(), both())
    expect(written.kind).toBe('written')
    expect(await read('app.yaml')).toBe(STUDIO)
    expect(await read('config/clients.yaml')).toBe(RENAMED)
    const versions = (await readdir(join(state.dir, 'data', 'history'), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name)
    expect(versions).toHaveLength(1)
    const version = join(state.dir, 'data', 'history', versions[0] ?? '')
    expect(await readFile(join(version, 'app.yaml'), 'utf-8')).toBe(ROOT)
    expect(await readFile(join(version, 'config', 'clients.yaml'), 'utf-8')).toBe(CLIENTS)
  })

  test('writes none when one changed since it was read, and names it', async () => {
    const written = await writeConfigFiles(context(), both(RENAMED, sha('something else')))
    expect(written).toMatchObject({ kind: 'stopped', path: 'config/clients.yaml' })
    expect(await read('app.yaml')).toBe(ROOT)
    expect(await read('config/clients.yaml')).toBe(CLIENTS)
  })

  test('writes none when the app they make together would not load', async () => {
    const broken = CLIENTS.replace('single-line-text', 'no-such-type')
    const written = await writeConfigFiles(context(), both(broken))
    expect(written.kind).toBe('stopped')
    expect(await read('app.yaml')).toBe(ROOT)
    expect(await read('config/clients.yaml')).toBe(CLIENTS)
  })

  test('writes none when one is reached through a link to elsewhere', async () => {
    const elsewhere = join(state.dir, 'elsewhere.yaml')
    await writeFile(elsewhere, CLIENTS)
    await rm(at('config/clients.yaml'))
    await symlink(elsewhere, at('config/clients.yaml'))
    const written = await writeConfigFiles(context(), both())
    expect(written).toMatchObject({ kind: 'stopped', path: 'config/clients.yaml' })
    expect(await read('app.yaml')).toBe(ROOT)
    expect(await readFile(elsewhere, 'utf-8')).toBe(CLIENTS)
  })
})

describe('readSnapshot', () => {
  test('gives an app in several files as one text, and an app in one file as it is', async () => {
    const several = await readSnapshot(context())
    expect(Bun.YAML.parse(several.assembled?.text ?? '')).toEqual(several.parsed)
    expect(several.assembled?.texts.size).toBe(2)
    await writeFile(at('app.yaml'), 'name: atelier\n')
    expect((await readSnapshot(context())).assembled).toBeUndefined()
  })

  test('refuses a file outside the folder, unless nothing declared the folder a boundary', async () => {
    const elsewhere = join(state.dir, 'elsewhere.yaml')
    await writeFile(elsewhere, CLIENTS)
    await writeFile(at('app.yaml'), ROOT.replace('./config/clients.yaml', elsewhere))
    const env = { ...context().env, SOVRIUM_PROJECT_DIR: context().projectDir }
    expect(readSnapshot({ ...context(), env })).rejects.toThrow('outside the project directory')
    const open = await readSnapshot({ ...context(), env, readsBeyondProject: true })
    expect(open.parsed).toMatchObject({ tables: [{ name: 'clients' }] })
  })
})
