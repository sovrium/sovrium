/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { writeContextOf } from './mcp-apps-write-context'
import { buildConfigWriteOperations } from './mcp-config-write'

const APP = 'name: atelier\nversion: 1.0.0\n'

const state = { dir: '', lockDir: process.env['SOVRIUM_LOCK_DIR'] }

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

/** The project read from `root`, as the one-app form writes it. */
const contextOf = (root: string) => ({
  appName: 'atelier',
  projectDir: state.dir,
  configPath: join(state.dir, root),
  env: {
    SOVRIUM_LOCK_DIR: join(state.dir, 'lock'),
    SOVRIUM_DATA_DIR: join(state.dir, 'data'),
  },
})

const writeIn = async (context: Parameters<typeof buildConfigWriteOperations>[0], path: string) => {
  const before = await readFile(join(state.dir, path), 'utf-8').catch(() => '')
  const outcome = await buildConfigWriteOperations(context).writeFile({
    path,
    content: `${APP}description: Clients and invoices\n`,
    expectedSha: digest(before),
    acknowledgeDataLoss: false,
  })
  return outcome.kind === 'result' ? 'written' : outcome.message
}

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-root-unit-'))
  process.env['SOVRIUM_LOCK_DIR'] = join(state.dir, 'lock')
})

afterEach(async () => {
  if (state.lockDir === undefined) delete process.env['SOVRIUM_LOCK_DIR']
  else process.env['SOVRIUM_LOCK_DIR'] = state.lockDir
  await rm(state.dir, { recursive: true, force: true })
})

describe('the one root config of an app', () => {
  test('is the only file of a root name a write puts in the project folder', async () => {
    for (const [root, other] of [
      ['app.yml', 'app.yaml'],
      ['app.yaml', 'app.yml'],
      ['atelier.yaml', 'app.yaml'],
    ] as const) {
      await writeFile(join(state.dir, root), APP)
      const refused = await writeIn(contextOf(root), other)
      expect(refused).toContain(`this app is read from ${root}`)
      expect(existsSync(join(state.dir, other))).toBe(false)
      expect(await writeIn(contextOf(root), root)).toBe('written')
      await rm(join(state.dir, root))
    }
  })

  test('is compared with a name as the volume compares names', async () => {
    await writeFile(join(state.dir, 'app.yml'), APP)
    const ignored = existsSync(join(state.dir, 'APP.YML'))
    const answer = await writeIn(contextOf('app.yml'), 'App.yaml')
    if (ignored) expect(answer).toContain('this app is read from app.yml')
    else expect(answer).toBe('written')
  })

  test('leaves a file of that name in a subfolder a partial like any other', async () => {
    await writeFile(join(state.dir, 'app.yml'), APP)
    await mkdir(join(state.dir, 'config'))
    expect(await writeIn(contextOf('app.yml'), 'config/app.yaml')).toBe('written')
  })

  test('is the only one in the app folder too, when the project folder is above it', async () => {
    await mkdir(join(state.dir, 'apps', 'studio', 'config'), { recursive: true })
    await writeFile(join(state.dir, 'apps', 'studio', 'app.yml'), APP)
    const context = contextOf('apps/studio/app.yml')
    expect(await writeIn(context, 'apps/studio/app.yaml')).toContain(
      'this app is read from apps/studio/app.yml'
    )
    expect(existsSync(join(state.dir, 'apps', 'studio', 'app.yaml'))).toBe(false)
    expect(await writeIn(context, 'apps/studio/app.yml')).toBe('written')
    expect(await writeIn(context, 'apps/studio/config/app.yaml')).toBe('written')
  })

  test('is not written again under its old name once it was renamed', async () => {
    await writeFile(join(state.dir, 'app.yaml'), APP)
    expect(await writeIn(contextOf('app.yaml'), 'app.yaml')).toBe('written')
    for (const renamed of ['app.yml', 'studio.yaml']) {
      await rename(join(state.dir, 'app.yaml'), join(state.dir, renamed))
      for (const answer of [
        await writeIn(contextOf('app.yaml'), 'app.yaml'),
        await writeIn(contextOf('app.yaml'), 'app.yml'),
      ]) {
        expect(answer).toContain('app.yaml, the file this session reads the app from, is no longer')
        expect(answer).toContain(
          renamed === 'app.yml'
            ? 'Restart the session to work on app.yml'
            : "Restart the session to work on the app's root config as it is named now"
        )
      }
      expect(existsSync(join(state.dir, 'app.yaml'))).toBe(false)
      await rename(join(state.dir, renamed), join(state.dir, 'app.yaml'))
    }
  })

  test('is held to in the several-apps form too', async () => {
    await writeFile(join(state.dir, 'app.yml'), APP)
    const app = { folder: state.dir, appName: 'atelier', listed: { id: 'atelier' } }
    const context = writeContextOf(app as never, join(state.dir, 'app.yml'))
    expect(await writeIn(context, 'app.yaml')).toContain('this app is read from app.yml')
    expect(await writeIn(context, 'app.yml')).toBe('written')
  })
})
