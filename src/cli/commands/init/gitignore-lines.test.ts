/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { completeGitignore, missingIgnoreLines } from './gitignore-lines'

const ALL = ['.sovrium/', '.env', '.env.local']

describe('missingIgnoreLines', () => {
  test('asks for nothing when the three are there, whatever the line endings', () => {
    expect(missingIgnoreLines('.sovrium/\n.env\n.env.local\n')).toEqual([])
    expect(missingIgnoreLines('\uFEFF.sovrium\r\n.env  \r\n.env.local')).toEqual([])
  })

  test('asks for each one that is absent, a comment or a near name not counting', () => {
    expect(missingIgnoreLines('')).toEqual(ALL)
    expect(missingIgnoreLines('# .env\n.env.local\n.envrc\n')).toEqual(['.sovrium/', '.env'])
  })

  test.each(['!.env', '!/.env', '!**/.env', '!.env*', '!.en[v]', '!*', '!\\.env'])(
    'asks again for a name that a later %s line brings back',
    (line) => {
      expect(missingIgnoreLines(`.sovrium/\n.env\n.env.local\n${line}\n`)).toContain('.env')
    }
  )

  test.each([
    '!.ENV',
    '!.[[:lower:]]*',
    '!***/.env',
    '!.env\u0000.example',
    '!.env\u200B',
    '!.env\t',
    '!?env',
    '!.e*v',
    '!config/.env',
    '!config/*',
    '!{.env,x}',
  ])('asks again for a name a later %j line may bring back', (line) => {
    expect(missingIgnoreLines(`.sovrium/\n.env\n.env.local\n${line}\n`)).toContain('.env')
  })

  test.each(['!.SOVRIUM/', '!.sovrium', '!.sovrium/**', '!/.s*m/'])(
    'asks again for the data directory a later %s line may bring back',
    (line) => {
      expect(missingIgnoreLines(`.sovrium/\n.env\n.env.local\n${line}\n`)).toContain('.sovrium/')
    }
  )

  test('leaves alone a ! line that comes first, or that names something else', () => {
    expect(missingIgnoreLines('!.env\n.sovrium/\n.env\n.env.local\n')).toEqual([])
    for (const line of ['!.env.example', '!.env.*.example', '!*.md', '!docs/', '!.vscode/s.json']) {
      expect(missingIgnoreLines(`.sovrium/\n.env\n.env.local\n${line}\n`), line).toEqual([])
    }
  })

  test.each(['.env\t', '.env\u00A0', '.env\u200B', '.env\r\r', '\uFEFF\uFEFF.env', '.env\u0000'])(
    'does not take %j for a line that ignores .env',
    (line) => {
      expect(missingIgnoreLines(`${line}\n.sovrium/\n.env.local\n`)).toEqual(['.env'])
    }
  )
})

describe('completeGitignore', () => {
  test('git ignores the three once it is completed, whatever the file held', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-gitignore-'))
    const git = (...args: readonly string[]) =>
      Bun.spawnSync(['git', '-C', dir, '-c', 'core.excludesFile=/dev/null', ...args])
    const own = [
      '\uFEFF\uFEFF.env\n.env.local\t\n',
      '.env\n!.[[:lower:]]*\n',
      '.env\n!***/.env\n',
      '.env\n!.env\u0000\n',
      '.sovrium/\n!.SOVRIUM/\n!.ENV\n',
      '.env\r\r\n.env.local\u00A0',
    ]
    try {
      expect(git('init', '--quiet').exitCode).toBe(0)
      for (const text of own) {
        await writeFile(join(dir, '.gitignore'), text)
        await completeGitignore(dir)
        const ignored = git('check-ignore', '--no-index', '.env', '.env.local', '.sovrium/lock')
        expect(ignored.stdout.toString().trim().split('\n'), JSON.stringify(text)).toHaveLength(3)
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('adds what is missing after the bytes of the file, once', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-gitignore-'))
    const path = join(dir, '.gitignore')
    try {
      await writeFile(path, 'dist/\n!.env')
      await completeGitignore(dir)
      const completed = await readFile(path, 'utf8')
      expect(completed.startsWith('dist/\n!.env\n')).toBe(true)
      expect(completed.trimEnd().split('\n').slice(-3)).toEqual(ALL)
      await completeGitignore(dir)
      expect(await readFile(path, 'utf8')).toBe(completed)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
