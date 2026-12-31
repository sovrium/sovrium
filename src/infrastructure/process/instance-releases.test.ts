/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect, Logger } from 'effect'
import { envFileContent, writeReleaseDirectory } from './instance-releases'

/**
 * How systemd's `EnvironmentFile=` reads a `NAME="value"` line: inside double
 * quotes a backslash escapes `"`, `\`, `` ` `` and `$` (and is kept before any
 * other character), and nothing else is touched.
 */
const readQuotedLine = (line: string): readonly [string, string] => {
  const equals = line.indexOf('=')
  const name = line.slice(0, equals)
  const quoted = line.slice(equals + 1)
  expect(quoted.startsWith('"')).toBe(true)
  expect(quoted.endsWith('"')).toBe(true)
  const body = [...quoted.slice(1, -1)]
  const { value } = body.reduce(
    (state, char) => {
      if (state.escaped) {
        const kept = '"\\`$'.includes(char) ? char : `\\${char}`
        return { value: state.value + kept, escaped: false }
      }
      if (char === '\\') return { ...state, escaped: true }
      // An unescaped quote would end the value early.
      expect(char).not.toBe('"')
      return { value: state.value + char, escaped: false }
    },
    { value: '', escaped: false }
  )
  return [name, value]
}

describe('envFileContent', () => {
  test('writes one double-quoted NAME="value" line per variable', () => {
    expect(envFileContent({ PORT: '3001', NODE_ENV: 'production' })).toBe(
      'PORT="3001"\nNODE_ENV="production"\n'
    )
  })

  test('escapes the four characters systemd un-escapes inside double quotes', () => {
    expect(envFileContent({ A: 'say "hi" \\ `x` $HOME' })).toBe(
      'A="say \\"hi\\" \\\\ \\`x\\` \\$HOME"\n'
    )
  })

  test('every value survives systemd parsing byte for byte', () => {
    const env = {
      QUOTES: `"wrapped" and 'single'`,
      BACKSLASHES: 'C:\\path\\to\\file \\n not a newline',
      DOLLAR: '$HOME ${USER} $$',
      BACKTICKS: '`whoami`',
      SPACES: '   leading and trailing   ',
      EQUALS: 'a=b=c',
      HASH: '#not-a-comment # either',
      EMPTY: '',
      MIXED: ` "\\$\`=# `,
    }
    const lines = envFileContent(env).split('\n').slice(0, -1)
    expect(Object.fromEntries(lines.map(readQuotedLine))).toEqual(env)
  })
})

/** Write a release holding `paths`, and answer the files on disk and what was logged. */
const release = async (paths: readonly string[]) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-release-'))
  const logged: string[] = []
  const capture = Logger.make(({ message }) => {
    logged.push(String(message))
  })
  try {
    await Effect.runPromise(
      writeReleaseDirectory(
        dir,
        'a1b2c3',
        new Map(paths.map((path) => [path, new TextEncoder().encode(path)])),
        '0.51.1'
      ).pipe(Effect.provide(Logger.layer([capture])))
    )
    const written = await readdir(join(dir, 'rev-a1b2c3'), {
      recursive: true,
      withFileTypes: true,
    })
    const config = await readFile(join(dir, 'rev-a1b2c3', 'project', 'app.json'), 'utf8')
    return {
      files: written
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .toSorted(),
      config,
      logged,
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('writeReleaseDirectory', () => {
  test('skips an environment file and a data directory, says so, and writes the release', async () => {
    const { files, config, logged } = await release([
      'manifest.json',
      'project/app.json',
      'project/.Sovrium/database.db',
      'public/.env.production',
      'public/a\u001b[2K/.env',
      'public/.env.example',
    ])
    expect(files).toEqual(['.env.example', 'app.json', 'manifest.json'])
    expect(config).toBe('project/app.json')
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(
      'project/.Sovrium, public/.env.production and public/a\\x1b[2K/.env'
    )
  })

  test('skips a version control folder in any letter case, and never refuses the release', async () => {
    const { files, logged } = await release([
      'manifest.json',
      'project/app.json',
      'public/.git/config',
      'public/docs/.GIT',
      'public/.hg/hgrc',
      'public/.gitignore',
    ])
    expect(files).toEqual(['.gitignore', 'app.json', 'manifest.json'])
    expect(logged[0]).toContain('public/.git, public/.hg and public/docs/.GIT')
  })

  test('logs nothing for a release that holds neither', async () => {
    const { files, logged } = await release(['manifest.json', 'project/app.json'])
    expect(files).toEqual(['app.json', 'manifest.json'])
    expect(logged).toEqual([])
  })
})
