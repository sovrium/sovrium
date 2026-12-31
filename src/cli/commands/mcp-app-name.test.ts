/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { resolveAppName } from './mcp-app-name'

const state: { dir: string; said: string; restore: () => void } = {
  dir: '',
  said: '',
  restore: () => undefined,
}

const put = async (path: string, content: string) => {
  await mkdir(dirname(join(state.dir, path)), { recursive: true })
  await writeFile(join(state.dir, path), content)
}

const nameOf = async (configPath: string) => resolveAppName(join(state.dir, configPath), state.dir)

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-app-name-unit-'))
  state.said = ''
  const spy = spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    state.said += String(chunk)
    return true
  })
  state.restore = () => spy.mockRestore()
})

afterEach(async () => {
  state.restore()
  await rm(state.dir, { recursive: true, force: true })
})

describe('the name the config tools are served under', () => {
  test('is the one the config declares, read from an ordinary file too', async () => {
    await put('config/name.yaml', 'atelier\n')
    await put('app.yaml', 'name: { $ref: ./config/name.yaml }\n')
    expect(await nameOf('app.yaml')).toBe('atelier')
    expect(state.said).toBe('')
  })

  test('is never read from a protected location', async () => {
    for (const path of ['.claude/name.yaml', 'config/.name.yaml', '.env.yaml']) {
      await put(path, 'lumiere-4471\n')
      await put('app.yaml', `name: { $ref: ./${path} }\n`)
      expect(await nameOf('app.yaml')).toBe('sovrium')
      expect(state.said).toContain(path)
      expect(state.said).not.toContain('lumiere')
    }
  })

  test('is the plain one of the root when another part points at a protected location', async () => {
    await put('.claude/about.yaml', 'lumiere-4471\n')
    await put('app.yaml', 'name: atelier\ndescription: { $ref: ./.claude/about.yaml }\n')
    expect(await nameOf('app.yaml')).toBe('atelier')
    expect(state.said).not.toContain('lumiere')
  })

  test('says which file does not parse and repeats nothing of it', async () => {
    await put('config/about.json', '{"text": lumiere4471}')
    await put('app.yaml', 'name: atelier\ndescription: { $ref: ./config/about.json }\n')
    expect(await nameOf('app.yaml')).toBe('atelier')
    expect(state.said).toContain('config/about.json')
    await put('app.json', '{"name": lumiere4471}')
    expect(await nameOf('app.json')).toBe('sovrium')
    expect(state.said).toContain('app.json does not load')
    await put('app.yaml', 'name: atelier\nlumiere: &one { a: 1 }\nother: { lumiere: *one }\n')
    await nameOf('app.yaml')
    expect(state.said).toContain('app.yaml does not load')
    expect(state.said).not.toContain('lumiere')
  })
})
